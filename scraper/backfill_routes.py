#!/usr/bin/env python3
"""
Resumable, rate-limit-conscious backfill for Strava club GPS routes.

Phase 1: Discover club members via /clubs/{id}/members and monthly activity IDs
         via /athletes/{athlete_id}/interval.
Phase 2: Fetch /activities/{id}/streams?stream_types[]=latlng, simplify with RDP
         (default 3.0 m), encode as Google Polyline5, and checkpoint to disk.

Exports canonical JSON (default: web/public/routes-{year}.json) — both checkpoint
and output files are gitignored so raw route data never enters git.
"""

import argparse
import gzip
import json
import os
import random
import re
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

from bs4 import BeautifulSoup

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scraper.config import get_effective_distance, get_team, to_title_case
from scraper.fetch_territory_sample import OUTDOOR_SPORTS, parse_stats_array
from scraper.routes_etl import process_activity_stream, unescape_js_str
from scraper.strava import NZ_TZ, StravaClubScraper

_ATHLETE_HREF_RE = re.compile(r"^/athletes/(\d+)$")
_WAF_MARKERS = (
    "cloudfront",
    "x-amzn-waf",
    "captcha",
    "just a moment",
    "attention required",
    "request blocked",
)


class AuthExpiredError(Exception):
    """Raised when Strava returns 401 or redirects to /login."""


class WafBlockedError(Exception):
    """Raised when Strava returns a CloudFront/WAF 403 block."""


class RateLimitedError(Exception):
    """Raised when Strava still returns 429 after retry backoff."""


def parse_club_members(html: str) -> List[Dict[str, str]]:
    """Extract unique club members from /clubs/{id}/members table rows."""
    soup = BeautifulSoup(html, "html.parser")
    links = soup.select('td[class*="membersTables_athleteColumn"] a[href^="/athletes/"]')
    if not links:
        links = [
            a
            for a in soup.select('tr a[href^="/athletes/"]')
            if not a.find_parent("nav")
        ]

    seen: Set[str] = set()
    members: List[Dict[str, str]] = []
    for a in links:
        href = (a.get("href") or "").strip()
        m = _ATHLETE_HREF_RE.match(href)
        if not m:
            continue
        aid = m.group(1)
        full_name = a.get_text(" ", strip=True)
        if not full_name or aid in seen:
            continue
        seen.add(aid)
        first = to_title_case(full_name.split()[0])
        members.append({"athlete_id": aid, "full_name": full_name, "name": first})

    return members


def _parse_iso_dt(date_str: str) -> Optional[Tuple[int, str]]:
    """Parse ISO UTC/offset datetime into (unix_ts, YYYY-MM-DD in Pacific/Auckland)."""
    if not date_str:
        return None
    try:
        dt = datetime.fromisoformat(date_str.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        nz_dt = dt.astimezone(NZ_TZ)
        return int(dt.timestamp()), nz_dt.strftime("%Y-%m-%d")
    except ValueError:
        return None


def _extract_prefetched_entries(js_text: str) -> List[Dict[str, Any]]:
    """Extract appContext.preFetchedEntries from an athlete interval JS response."""
    for line in js_text.splitlines():
        if "preFetchedEntries" not in line:
            continue
        m = re.search(r'\.html\("((?:[^"\\]|\\.)*)"\)', line)
        if not m:
            continue
        decoded = unescape_js_str(m.group(1))
        soup = BeautifulSoup(decoded, "html.parser")
        for div in soup.find_all(attrs={"data-react-props": True}):
            try:
                obj = json.loads(div["data-react-props"])
            except (TypeError, ValueError):
                continue
            ctx = obj.get("appContext")
            if isinstance(ctx, dict) and isinstance(ctx.get("preFetchedEntries"), list):
                return ctx["preFetchedEntries"]
    return []


def parse_interval_entries(
    js_text: str,
    year: int,
    member_id: str,
    member_name: str,
) -> List[Dict[str, Any]]:
    """Extract GPS-candidate activity metadata for one athlete-month interval response."""
    entries = _extract_prefetched_entries(js_text)
    year_prefix = f"{year}-"
    target_id = str(member_id)
    target_name = to_title_case(member_name)
    candidates: List[Dict[str, Any]] = []
    seen_ids: Set[str] = set()

    for item in entries:
        if not isinstance(item, dict):
            continue
        ent = item.get("entity")
        if ent == "Activity" and isinstance(item.get("activity"), dict):
            act = item["activity"]
            aid = str(act.get("id") or "")
            if not aid or aid in seen_ids:
                continue
            has_map = bool((act.get("mapAndPhotos") or {}).get("activityMap"))
            if not has_map:
                continue
            parsed_dt = _parse_iso_dt(act.get("startDate") or "")
            if not parsed_dt:
                continue
            start_ts, date_ymd = parsed_dt
            if not date_ymd.startswith(year_prefix):
                continue

            atype = act.get("type") or "Workout"
            parsed_stats = parse_stats_array(act.get("stats") or [], act.get("elapsedTime"))
            act_year = int(date_ymd[:4]) if len(date_ymd) >= 4 and date_ymd[:4].isdigit() else year
            team = get_team(target_name, year=act_year)
            effort = get_effective_distance(
                parsed_stats["distance_km"],
                atype,
                target_name,
                parsed_stats["pace"],
                duration_min=parsed_stats["duration_min"],
                year=act_year,
            )
            seen_ids.add(aid)
            candidates.append(
                {
                    "id": aid,
                    "athleteId": target_id,
                    "name": target_name,
                    "team": team,
                    "type": atype,
                    "title": (act.get("activityName") or "").strip(),
                    "dateStr": date_ymd,
                    "startTs": start_ts,
                    "distanceKm": parsed_stats["distance_km"],
                    "effort": effort,
                }
            )
        elif ent == "GroupActivity":
            for ga in (item.get("rowData") or {}).get("activities", []):
                if not isinstance(ga, dict):
                    continue
                aid = str(ga.get("activity_id") or ga.get("entity_id") or "")
                if not aid or aid in seen_ids:
                    continue
                ga_athlete_id = str(ga.get("athlete_id") or "")
                raw_name = ga.get("athlete_firstname") or (ga.get("athlete_name") or "").split(" ")[0]
                ga_name = to_title_case(raw_name)
                # Keep only entries belonging to the profile athlete being scanned
                if ga_athlete_id and ga_athlete_id != target_id:
                    continue
                if not ga_athlete_id and ga_name and ga_name.lower() != target_name.lower():
                    continue
                atype = ga.get("type") or "Workout"
                if atype not in OUTDOOR_SPORTS:
                    continue
                parsed_dt = _parse_iso_dt(ga.get("start_date") or ga.get("start_date_local") or "")
                if not parsed_dt:
                    continue
                start_ts, date_ymd = parsed_dt
                if not date_ymd.startswith(year_prefix):
                    continue

                parsed_stats = parse_stats_array(ga.get("stats") or [], ga.get("elapsed_time"))
                act_year = int(date_ymd[:4]) if len(date_ymd) >= 4 and date_ymd[:4].isdigit() else year
                team = get_team(target_name, year=act_year)
                effort = get_effective_distance(
                    parsed_stats["distance_km"],
                    atype,
                    target_name,
                    parsed_stats["pace"],
                    duration_min=parsed_stats["duration_min"],
                    year=act_year,
                )
                seen_ids.add(aid)
                candidates.append(
                    {
                        "id": aid,
                        "athleteId": target_id,
                        "name": target_name,
                        "team": team,
                        "type": atype,
                        "title": (ga.get("name") or ga.get("activity_name") or "").strip(),
                        "dateStr": date_ymd,
                        "startTs": start_ts,
                        "distanceKm": parsed_stats["distance_km"],
                        "effort": effort,
                    }
                )

    return candidates


def _is_waf_block(response: Any) -> bool:
    headers_blob = " ".join(f"{k}:{v}" for k, v in (response.headers or {}).items()).lower()
    body_sample = (response.text or "")[:2000].lower()
    combined = f"{headers_blob}\n{body_sample}"
    return any(marker in combined for marker in _WAF_MARKERS)


def _safe_get(
    scraper: StravaClubScraper,
    url: str,
    headers: Dict[str, str],
    timeout: int = 20,
    allow_403_private: bool = False,
) -> Any:
    """Perform a GET with auth checks, WAF detection, and 429 exponential backoff."""
    backoffs = (45.0, 90.0)
    for attempt in range(len(backoffs) + 1):
        res = scraper.session.get(url, headers=headers, timeout=timeout, allow_redirects=True)
        final_url = str(getattr(res, "url", "") or "").lower()
        if res.status_code == 401 or "/login" in final_url:
            raise AuthExpiredError(f"Strava session rejected or expired (HTTP {res.status_code}, url={final_url}).")
        if res.status_code == 403:
            if _is_waf_block(res) or not allow_403_private:
                raise WafBlockedError(f"Strava returned HTTP 403 (WAF/CloudFront block) on {url}.")
            return res
        if res.status_code == 429:
            if attempt >= len(backoffs):
                raise RateLimitedError(f"HTTP 429 persisted after backoff on {url}.")
            wait_s = backoffs[attempt]
            print(f"  HTTP 429 on {url} — backing off {wait_s:.0f}s before retry...", file=sys.stderr)
            time.sleep(wait_s)
            continue
        return res
    raise RateLimitedError(f"Exhausted retries on {url}.")


def _default_state(year: int, epsilon_m: float) -> Dict[str, Any]:
    return {
        "year": year,
        "epsilon_m": epsilon_m,
        "members": {},
        "discovered_months": [],
        "candidates": {},
        "routes": {},
        "skipped": {},
    }


def load_state(path: Path, year: int, epsilon_m: float) -> Dict[str, Any]:
    if not path.exists():
        return _default_state(year, epsilon_m)
    with path.open("r", encoding="utf-8") as f:
        data = json.load(f)
    data.setdefault("year", year)
    data.setdefault("epsilon_m", epsilon_m)
    data.setdefault("members", {})
    data.setdefault("discovered_months", [])
    data.setdefault("candidates", {})
    data.setdefault("routes", {})
    data.setdefault("skipped", {})
    return data


def save_state_atomic(path: Path, state: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".backfill_tmp_", suffix=".json", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False)
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def export_routes(state: Dict[str, Any], output_path: Path) -> Tuple[int, int]:
    activities = sorted(
        state["routes"].values(),
        key=lambda a: (int(a.get("startTs", 0)), str(a.get("id", ""))),
    )
    payload = {
        "version": 1,
        "year": state["year"],
        "epsilonM": state["epsilon_m"],
        "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "count": len(activities),
        "activities": activities,
    }
    raw_bytes = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_bytes(raw_bytes)
    gz_bytes = len(gzip.compress(raw_bytes, compresslevel=6))
    return len(raw_bytes), gz_bytes


def print_status(state: Dict[str, Any]) -> None:
    members = state["members"]
    candidates = state["candidates"]
    routes = state["routes"]
    skipped = state["skipped"]
    discovered_keys = set(state["discovered_months"])

    by_name: Dict[str, Dict[str, int]] = {}
    for mid, m in members.items():
        name = m["name"]
        row = by_name.setdefault(name, {"months": 0, "gps": 0, "fetched": 0, "skipped": 0, "remaining": 0})
        row["months"] += sum(1 for k in discovered_keys if k.startswith(f"{mid}:"))

    for aid, meta in candidates.items():
        name = meta["name"]
        row = by_name.setdefault(name, {"months": 0, "gps": 0, "fetched": 0, "skipped": 0, "remaining": 0})
        row["gps"] += 1
        if aid in routes:
            row["fetched"] += 1
        elif aid in skipped:
            row["skipped"] += 1
        else:
            row["remaining"] += 1

    print(
        f"State summary ({state['year']}, epsilon={state['epsilon_m']}m): "
        f"{len(members)} members, {len(discovered_keys)} athlete-months discovered, "
        f"{len(routes)} fetched, {len(skipped)} skipped, "
        f"{len(candidates) - len(routes) - len(skipped)} remaining"
    )
    print(f"{'Athlete':<12} {'Months':>6} {'GPS':>5} {'Fetched':>7} {'Skipped':>7} {'Left':>5}")
    print("-" * 48)
    for name in sorted(by_name):
        r = by_name[name]
        print(f"{name:<12} {r['months']:>6} {r['gps']:>5} {r['fetched']:>7} {r['skipped']:>7} {r['remaining']:>5}")


def _parse_months_arg(raw: Optional[str], year: int) -> List[str]:
    if not raw:
        return [f"{year}{m:02d}" for m in range(1, 13)]
    months: List[str] = []
    for tok in raw.split(","):
        s = tok.strip()
        if not s:
            continue
        if re.fullmatch(r"\d{6}", s):
            months.append(s)
        elif s.isdigit() and 1 <= int(s) <= 12:
            months.append(f"{year}{int(s):02d}")
        else:
            raise ValueError(f"Invalid month token: {s!r} (expected YYYYMM or 1..12)")
    return months


def _sleep_jitter(base: float, max_jitter: float) -> None:
    if base <= 0 and max_jitter <= 0:
        return
    time.sleep(max(0.0, base) + random.uniform(0.0, max(0.0, max_jitter)))


def main() -> int:
    parser = argparse.ArgumentParser(description="Resumable Strava GPS route backfill with RDP polyline ETL.")
    parser.add_argument("--year", type=int, default=2026)
    parser.add_argument("--athletes", type=str, default=None, help="Comma-separated first names to include.")
    parser.add_argument("--months", type=str, default=None, help="Comma-separated YYYYMM or 1..12 months.")
    parser.add_argument("--epsilon-m", type=float, default=3.0, help="RDP simplification tolerance in meters.")
    parser.add_argument("--discovery-delay", type=float, default=1.2, help="Base delay between interval requests (s).")
    parser.add_argument("--stream-delay", type=float, default=1.5, help="Base delay between stream requests (s).")
    parser.add_argument("--max-streams", type=int, default=0, help="Stop after fetching N new streams (0 = unlimited).")
    parser.add_argument("--discover-only", action="store_true", help="Run Phase 1 discovery only.")
    parser.add_argument("--export-only", action="store_true", help="Rebuild output JSON from checkpoint only.")
    parser.add_argument("--status", action="store_true", help="Print checkpoint progress summary and exit.")
    parser.add_argument("--state", type=Path, default=None, help="Checkpoint JSON path.")
    parser.add_argument("--output", type=Path, default=None, help="Exported routes JSON path.")
    args = parser.parse_args()

    state_path = args.state or (REPO_ROOT / "scraper" / f".backfill_{args.year}_state.json")
    output_path = args.output or (REPO_ROOT / "web" / "public" / f"routes-{args.year}.json")

    state = load_state(state_path, args.year, args.epsilon_m)

    if args.status:
        print_status(state)
        return 0

    if args.export_only:
        raw_sz, gz_sz = export_routes(state, output_path)
        print_status(state)
        print(f"Exported {output_path}: {raw_sz / 1024:.1f} KB raw, {gz_sz / 1024:.1f} KB gzipped")
        return 0

    months = _parse_months_arg(args.months, args.year)
    athlete_filter = (
        {a.strip().lower() for a in args.athletes.split(",") if a.strip()}
        if args.athletes
        else None
    )

    scraper = StravaClubScraper()
    if not scraper.session_cookie:
        print("Error: STRAVA_SESSION_COOKIE is missing.", file=sys.stderr)
        return 2

    discovered_set: Set[str] = set(state["discovered_months"])
    exit_code = 0
    new_streams = 0

    try:
        # Phase 1: discover club members if not yet cached
        if not state["members"]:
            print(f"Fetching club members for club {scraper.club_id}...", file=sys.stderr)
            r_mem = _safe_get(
                scraper,
                f"https://www.strava.com/clubs/{scraper.club_id}/members",
                headers={"Referer": f"https://www.strava.com/clubs/{scraper.club_id}"},
                timeout=20,
            )
            if r_mem.status_code != 200:
                print(f"Error: /members returned HTTP {r_mem.status_code}", file=sys.stderr)
                return 1
            parsed_members = parse_club_members(r_mem.text)
            if not parsed_members:
                print("Error: parsed 0 club members from /members HTML.", file=sys.stderr)
                return 1
            for m in parsed_members:
                state["members"][m["athlete_id"]] = {
                    "name": m["name"],
                    "full_name": m["full_name"],
                }
            save_state_atomic(state_path, state)
            print(f"Discovered {len(parsed_members)} club members.", file=sys.stderr)

        target_members = [
            (aid, info["name"], info["full_name"])
            for aid, info in state["members"].items()
            if athlete_filter is None or info["name"].lower() in athlete_filter
        ]
        target_members.sort(key=lambda t: t[1])

        if athlete_filter is not None and not target_members:
            print(f"Error: no club members matched --athletes={args.athletes!r}", file=sys.stderr)
            return 1

        # Phase 1b: discover monthly activity IDs
        for aid, name, _full_name in target_members:
            athlete_changed = False
            for ym in months:
                key = f"{aid}:{ym}"
                if key in discovered_set:
                    continue
                url = (
                    f"https://www.strava.com/athletes/{aid}/interval"
                    f"?interval={ym}&interval_type=month&chart_type=miles&year_offset=0"
                )
                res = _safe_get(
                    scraper,
                    url,
                    headers={
                        "X-Requested-With": "XMLHttpRequest",
                        "Referer": f"https://www.strava.com/athletes/{aid}",
                    },
                    timeout=25,
                )
                if res.status_code != 200:
                    print(f"  WARN {name} {ym}: HTTP {res.status_code}", file=sys.stderr)
                else:
                    found = parse_interval_entries(res.text, args.year, aid, name)
                    added = 0
                    for cand in found:
                        cid = cand["id"]
                        if cid not in state["candidates"]:
                            state["candidates"][cid] = cand
                            added += 1
                    discovered_set.add(key)
                    state["discovered_months"] = sorted(discovered_set)
                    athlete_changed = True
                    print(f"  Discover {name:<10} {ym}: {len(found)} GPS ({added} new)", file=sys.stderr)
                _sleep_jitter(args.discovery_delay, 0.4)
            if athlete_changed:
                save_state_atomic(state_path, state)

        # Phase 2: fetch GPS streams
        if not args.discover_only:
            allowed_months = set(months)
            pending = [
                meta
                for cid, meta in state["candidates"].items()
                if cid not in state["routes"]
                and cid not in state["skipped"]
                and (athlete_filter is None or meta["name"].lower() in athlete_filter)
                and meta["dateStr"].replace("-", "")[:6] in allowed_months
            ]
            pending.sort(key=lambda m: (m["dateStr"], m["startTs"], m["id"]))
            print(f"Pending GPS streams to fetch: {len(pending)}", file=sys.stderr)

            for idx, meta in enumerate(pending, start=1):
                if args.max_streams > 0 and new_streams >= args.max_streams:
                    print(f"Reached --max-streams={args.max_streams}; stopping cleanly.", file=sys.stderr)
                    break

                cid = meta["id"]
                stream_url = f"https://www.strava.com/activities/{cid}/streams?stream_types[]=latlng"
                sr = _safe_get(
                    scraper,
                    stream_url,
                    headers={"X-Requested-With": "XMLHttpRequest", "Accept": "application/json"},
                    timeout=20,
                    allow_403_private=True,
                )

                if sr.status_code == 404:
                    state["skipped"][cid] = {"reason": "404", "name": meta["name"], "dateStr": meta["dateStr"]}
                    print(f"  [{idx}/{len(pending)}] {meta['name']} {meta['dateStr']} {cid} -> 404 (skipped)", file=sys.stderr)
                elif sr.status_code == 403:
                    state["skipped"][cid] = {"reason": "403_private", "name": meta["name"], "dateStr": meta["dateStr"]}
                    print(f"  [{idx}/{len(pending)}] {meta['name']} {meta['dateStr']} {cid} -> 403 private (skipped)", file=sys.stderr)
                elif sr.status_code != 200:
                    print(f"  [{idx}/{len(pending)}] {meta['name']} {meta['dateStr']} {cid} -> HTTP {sr.status_code} (retry later)", file=sys.stderr)
                else:
                    try:
                        pts = sr.json().get("latlng") or []
                    except ValueError:
                        pts = []
                    route = process_activity_stream(meta, pts, epsilon_m=args.epsilon_m)
                    if route is None:
                        state["skipped"][cid] = {"reason": "no_gps", "name": meta["name"], "dateStr": meta["dateStr"]}
                        print(f"  [{idx}/{len(pending)}] {meta['name']} {meta['dateStr']} {cid} -> no GPS (skipped)", file=sys.stderr)
                    else:
                        state["routes"][cid] = route
                        new_streams += 1
                        print(
                            f"  [{idx}/{len(pending)}] {meta['name']} {meta['dateStr']} {cid} "
                            f"-> {route['rawPts']} -> {route['pts']} pts ({len(route['poly'])}B)",
                            file=sys.stderr,
                        )

                if idx % 10 == 0:
                    save_state_atomic(state_path, state)

                if idx < len(pending) and (args.max_streams <= 0 or new_streams < args.max_streams):
                    _sleep_jitter(args.stream_delay, 0.5)

    except AuthExpiredError as exc:
        print(f"Auth error: {exc}", file=sys.stderr)
        exit_code = 2
    except WafBlockedError as exc:
        print(f"WAF/CloudFront block: {exc}", file=sys.stderr)
        exit_code = 1
    except RateLimitedError as exc:
        print(f"Rate limited — progress saved, re-run later to resume: {exc}", file=sys.stderr)
        exit_code = 3
    except KeyboardInterrupt:
        print("\nInterrupted — saving checkpoint...", file=sys.stderr)
        exit_code = 130
    finally:
        state["discovered_months"] = sorted(discovered_set)
        save_state_atomic(state_path, state)
        raw_sz, gz_sz = export_routes(state, output_path)
        print_status(state)
        print(f"Exported {output_path}: {raw_sz / 1024:.1f} KB raw, {gz_sz / 1024:.1f} KB gzipped")

    return exit_code


if __name__ == "__main__":
    sys.exit(main())
