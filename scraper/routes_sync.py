"""Fetch GPS streams for newly scraped Strava activities and upload to Worker D1 ingest."""

import logging
import time
from datetime import datetime
from typing import Any, Dict, List, Optional, Sequence

import requests

from scraper.routes_etl import process_activity_stream
from scraper.strava import NZ_TZ

logger = logging.getLogger(__name__)

MAX_BATCH_SIZE = 250


def _to_date_ymd(act: Dict[str, Any]) -> str:
    ymd = str(act.get("date_ymd") or "").strip()
    if len(ymd) == 10 and ymd[4] == "-" and ymd[7] == "-":
        return ymd
    raw = str(act.get("date") or "").strip()
    for fmt in ("%m/%d/%Y", "%Y-%m-%d"):
        try:
            return datetime.strptime(raw, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return datetime.now(NZ_TZ).strftime("%Y-%m-%d")


def fetch_activity_route(
    scraper: Any,
    act: Dict[str, Any],
    epsilon_m: float = 3.0,
    timeout: int = 20,
) -> Optional[Dict[str, Any]]:
    """Fetch and simplify a single Strava activity GPS stream. Returns None when skipped."""
    activity_id = str(act.get("activity_id") or "").strip()
    if not activity_id.isdigit():
        return None

    url = f"https://www.strava.com/activities/{activity_id}/streams?stream_types[]=latlng"
    try:
        res = scraper.session.get(
            url,
            headers={
                "X-Requested-With": "XMLHttpRequest",
                "Accept": "application/json",
            },
            timeout=timeout,
        )
    except requests.RequestException as exc:
        logger.warning(f"Route fetch error for activity {activity_id}: {exc}")
        return None

    if res.status_code in (403, 404):
        logger.info(f"Skipping GPS stream for activity {activity_id} (HTTP {res.status_code}).")
        return None
    if res.status_code != 200:
        logger.warning(f"Unexpected HTTP {res.status_code} fetching GPS stream for activity {activity_id}.")
        return None

    try:
        payload = res.json()
    except ValueError:
        logger.warning(f"Invalid JSON stream payload for activity {activity_id}.")
        return None

    latlng = payload.get("latlng") if isinstance(payload, dict) else None
    if not isinstance(latlng, list) or len(latlng) < 2:
        return None

    meta = {
        "id": activity_id,
        "name": act.get("first_name", ""),
        "team": act.get("team", "Other"),
        "type": act.get("activity_type", "Workout"),
        "title": act.get("title", ""),
        "dateStr": _to_date_ymd(act),
        "startTs": int(act.get("start_ts") or 0),
        "distanceKm": float(act.get("distance_km") or 0.0),
        "effort": float(act.get("effective_distance_km") or 0.0),
    }
    route = process_activity_stream(meta, latlng, epsilon_m=epsilon_m)
    if route is not None:
        route["epsilonM"] = epsilon_m
    return route


def upload_routes(
    routes: Sequence[Dict[str, Any]],
    ingest_url: str,
    token: str,
    batch_size: int = 100,
    timeout: int = 30,
) -> Dict[str, Any]:
    """Upload simplified route dicts to POST /api/routes/ingest in chunks."""
    if not routes:
        return {"uploaded": 0, "batches": 0, "errors": []}

    chunk_size = max(1, min(batch_size, MAX_BATCH_SIZE))
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }

    uploaded = 0
    batches = 0
    errors: List[str] = []

    for start in range(0, len(routes), chunk_size):
        chunk = list(routes[start : start + chunk_size])
        batch_num = (start // chunk_size) + 1
        batches += 1

        last_err: Optional[str] = None
        succeeded = False
        for attempt in range(1, 3):
            try:
                res = requests.post(
                    ingest_url,
                    json={"activities": chunk},
                    headers=headers,
                    timeout=timeout,
                )
            except requests.RequestException as exc:
                last_err = f"Batch {batch_num} request error: {exc}"
                if attempt < 2:
                    time.sleep(1.5)
                continue

            if res.status_code == 200:
                try:
                    data = res.json()
                    uploaded += int(data.get("upserted", len(chunk)))
                except (TypeError, ValueError):
                    uploaded += len(chunk)
                succeeded = True
                break

            if res.status_code >= 500 and attempt < 2:
                last_err = f"Batch {batch_num} HTTP {res.status_code}: {res.text[:200]}"
                time.sleep(1.5)
                continue

            last_err = f"Batch {batch_num} HTTP {res.status_code}: {res.text[:200]}"
            break

        if not succeeded and last_err:
            errors.append(last_err)
            logger.warning(last_err)

    return {"uploaded": uploaded, "batches": batches, "errors": errors}


def sync_new_activity_routes(
    scraper: Any,
    activities: Sequence[Dict[str, Any]],
    ingest_url: str,
    token: str,
    epsilon_m: float = 3.0,
    delay_sec: float = 1.0,
) -> Dict[str, Any]:
    """Fetch GPS streams for newly appended activities and upload them to D1."""
    attempted = len(activities)
    fetched_routes: List[Dict[str, Any]] = []
    skipped = 0

    for idx, act in enumerate(activities):
        route = fetch_activity_route(scraper, act, epsilon_m=epsilon_m)
        if route is None:
            skipped += 1
        else:
            fetched_routes.append(route)
        if delay_sec > 0 and idx < attempted - 1:
            time.sleep(delay_sec)

    if not fetched_routes:
        return {
            "attempted": attempted,
            "fetched": 0,
            "skipped": skipped,
            "uploaded": 0,
            "errors": [],
            "routes_by_id": {},
        }

    upload_res = upload_routes(fetched_routes, ingest_url=ingest_url, token=token)
    return {
        "attempted": attempted,
        "fetched": len(fetched_routes),
        "skipped": skipped,
        "uploaded": upload_res["uploaded"],
        "errors": upload_res["errors"],
        "routes_by_id": {str(r["id"]): str(r["poly"]) for r in fetched_routes},
    }
