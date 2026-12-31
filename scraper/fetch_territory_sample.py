#!/usr/bin/env python3
"""
Fetch recent Strava club GPS streams in-memory and pipe them into
web/scripts/convert-h3.mjs so raw lat/lng coordinates never touch disk.
"""
import argparse
import json
import re
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scraper.config import get_effective_distance, get_team, to_title_case
from scraper.strava import NZ_TZ, StravaClubScraper, clean_number, parse_duration_string

OUTDOOR_SPORTS = {
    "Run",
    "TrailRun",
    "Trail Run",
    "Walk",
    "Hike",
    "Ride",
    "GravelRide",
    "Gravel Ride",
    "MountainBikeRide",
    "Mountain Bike Ride",
    "EBikeRide",
    "Rowing",
    "Kayaking",
    "StandUpPaddling",
}


def iso_to_nz_ymd(date_str: str) -> str:
    if not date_str:
        return datetime.now(NZ_TZ).strftime("%Y-%m-%d")
    try:
        dt = datetime.fromisoformat(date_str.replace("Z", "+00:00"))
        if dt.tzinfo is not None:
            dt = dt.astimezone(NZ_TZ)
        return dt.strftime("%Y-%m-%d")
    except Exception:
        return datetime.now(NZ_TZ).strftime("%Y-%m-%d")


def parse_stats_array(stats: List[Dict[str, Any]], elapsed_time: Any) -> Dict[str, float]:
    dist_km = 0.0
    duration_min = 0.0
    pace = 0.0
    stat_map: Dict[str, str] = {}
    for s in stats or []:
        k = s.get("key")
        v = s.get("value") or ""
        if k and v:
            stat_map[k] = v

    for prefix in ("stat_one", "stat_two", "stat_three", "stat_four"):
        sub_key = f"{prefix}_subtitle"
        val_key = prefix
        if sub_key in stat_map and val_key in stat_map:
            subtitle = stat_map[sub_key].lower()
            val_clean = re.sub(r"<[^>]+>", " ", stat_map[val_key]).strip()
            if "dist" in subtitle:
                if "meter" in val_clean.lower() or " m" in val_clean.lower():
                    dist_km = round(clean_number(val_clean.replace(",", "")) / 1000.0, 2)
                else:
                    dist_km = clean_number(val_clean)
            elif "time" in subtitle:
                duration_min = parse_duration_string(val_clean)
            elif "pace" in subtitle:
                p_match = re.search(r"(\d+):(\d{2})", val_clean)
                if p_match:
                    pace = round(float(p_match.group(1)) + float(p_match.group(2)) / 60.0, 2)
                else:
                    pace = clean_number(val_clean)

    if duration_min == 0.0 and elapsed_time:
        try:
            duration_min = round(float(elapsed_time) / 60.0, 2)
        except Exception:
            pass
    if pace == 0.0 and dist_km > 0 and duration_min > 0:
        pace = round(duration_min / dist_km, 2)

    return {"distance_km": dist_km, "duration_min": duration_min, "pace": pace}


def extract_candidates(entries: List[Dict[str, Any]]) -> tuple[List[Dict[str, Any]], int]:
    candidates: List[Dict[str, Any]] = []
    skipped_no_map = 0
    seen_ids: set[str] = set()

    for item in entries:
        if not isinstance(item, dict):
            continue
        ent = item.get("entity")
        if ent == "Activity" and item.get("activity"):
            act = item["activity"]
            aid = str(act.get("id") or "")
            if not aid or aid in seen_ids:
                continue
            has_map = bool((act.get("mapAndPhotos") or {}).get("activityMap"))
            if not has_map:
                skipped_no_map += 1
                continue

            athlete = act.get("athlete") or {}
            raw_name = athlete.get("firstName") or (athlete.get("athleteName") or "").split(" ")[0]
            first_name = to_title_case(raw_name)
            atype = act.get("type") or "Workout"
            parsed = parse_stats_array(act.get("stats") or [], act.get("elapsedTime"))
            date_ymd = iso_to_nz_ymd(act.get("startDate") or "")
            act_year = int(date_ymd[:4]) if len(date_ymd) >= 4 and date_ymd[:4].isdigit() else None
            team = get_team(first_name, year=act_year)
            eff = get_effective_distance(
                parsed["distance_km"],
                atype,
                first_name,
                parsed["pace"],
                duration_min=parsed["duration_min"],
                year=act_year,
            )

            seen_ids.add(aid)
            candidates.append(
                {
                    "id": aid,
                    "name": first_name,
                    "team": team,
                    "type": atype,
                    "dateStr": date_ymd,
                    "distanceKm": parsed["distance_km"],
                    "effort": eff,
                }
            )
        elif ent == "GroupActivity":
            for ga in (item.get("rowData") or {}).get("activities", []):
                aid = str(ga.get("activity_id") or ga.get("entity_id") or "")
                if not aid or aid in seen_ids:
                    continue
                atype = ga.get("type") or "Workout"
                if atype not in OUTDOOR_SPORTS:
                    skipped_no_map += 1
                    continue

                raw_name = ga.get("athlete_firstname") or (ga.get("athlete_name") or "").split(" ")[0]
                first_name = to_title_case(raw_name)
                parsed = parse_stats_array(ga.get("stats") or [], ga.get("elapsed_time"))
                date_ymd = iso_to_nz_ymd(ga.get("start_date") or ga.get("start_date_local") or "")
                act_year = int(date_ymd[:4]) if len(date_ymd) >= 4 and date_ymd[:4].isdigit() else None
                team = get_team(first_name, year=act_year)
                eff = get_effective_distance(
                    parsed["distance_km"],
                    atype,
                    first_name,
                    parsed["pace"],
                    duration_min=parsed["duration_min"],
                    year=act_year,
                )

                seen_ids.add(aid)
                candidates.append(
                    {
                        "id": aid,
                        "name": first_name,
                        "team": team,
                        "type": atype,
                        "dateStr": date_ymd,
                        "distanceKm": parsed["distance_km"],
                        "effort": eff,
                    }
                )

    return candidates, skipped_no_map


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch recent Strava club GPS streams into H3 JSON.")
    parser.add_argument("--limit", type=int, default=60, help="Max GPS activities to fetch streams for.")
    parser.add_argument("--delay", type=float, default=0.25, help="Delay between stream requests in seconds.")
    args = parser.parse_args()

    scraper = StravaClubScraper()
    feed_url = (
        f"https://www.strava.com/clubs/{scraper.club_id}/feed"
        f"?feed_type=club&club_id={scraper.club_id}&num_entries=100"
    )
    res = scraper.session.get(
        feed_url,
        headers={
            "Accept": "text/javascript, application/json, text/html, */*; q=0.01",
            "X-Requested-With": "XMLHttpRequest",
            "Referer": f"https://www.strava.com/clubs/{scraper.club_id}",
        },
        timeout=20,
    )
    if res.status_code != 200:
        raise RuntimeError(f"Club feed returned HTTP {res.status_code}")

    entries = res.json().get("entries", [])
    candidates, skipped_no_map = extract_candidates(entries)
    selected = candidates[: max(1, args.limit)]

    print(
        f"Feed entries: {len(entries)} | GPS candidates: {len(candidates)} "
        f"(fetching {len(selected)}) | Skipped no-map: {skipped_no_map}",
        file=sys.stderr,
    )

    activities_with_gps: List[Dict[str, Any]] = []
    skipped_errors = 0

    for idx, meta in enumerate(selected, start=1):
        aid = meta["id"]
        stream_url = f"https://www.strava.com/activities/{aid}/streams?stream_types[]=latlng"
        try:
            sr = scraper.session.get(
                stream_url,
                headers={"X-Requested-With": "XMLHttpRequest", "Accept": "application/json"},
                timeout=15,
            )
            if sr.status_code != 200:
                skipped_errors += 1
                print(f"  [{idx}/{len(selected)}] {meta['name']} {aid} -> HTTP {sr.status_code}", file=sys.stderr)
            else:
                pts = sr.json().get("latlng") or []
                if pts:
                    activities_with_gps.append({**meta, "latlng": pts})
                else:
                    skipped_no_map += 1
        except Exception as exc:
            skipped_errors += 1
            print(f"  [{idx}/{len(selected)}] {meta['name']} {aid} -> {exc}", file=sys.stderr)

        if idx < len(selected) and args.delay > 0:
            time.sleep(args.delay)

    payload = {
        "fetchedActivities": len(candidates) + skipped_no_map,
        "skippedNoMap": skipped_no_map,
        "skippedErrors": skipped_errors,
        "activities": activities_with_gps,
    }

    converter = REPO_ROOT / "web" / "scripts" / "convert-h3.mjs"
    proc = subprocess.run(
        ["node", str(converter)],
        input=json.dumps(payload).encode("utf-8"),
        capture_output=True,
        check=False,
    )
    if proc.returncode != 0:
        sys.stderr.write(proc.stderr.decode("utf-8", errors="replace"))
        sys.exit(proc.returncode)

    sys.stdout.write(proc.stdout.decode("utf-8", errors="replace"))


if __name__ == "__main__":
    main()
