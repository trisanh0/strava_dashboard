import argparse
import csv
import logging
import os
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import List, Dict, Any, Optional

# Ensure project root is in sys.path
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from scraper.config import POLL_INTERVAL_MINUTES, STRAVA_SESSION_COOKIE, STRAVA_CLUB_ID
from scraper.discord_notifier import DiscordNotifier
from scraper.sheet_sync import SheetSync
from scraper.strava import StravaClubScraper

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    handlers=[logging.StreamHandler(sys.stdout)]
)
logger = logging.getLogger("strava_scraper")


def save_activities_to_csv(activities: List[Dict[str, Any]], filepath: str) -> None:
    """Saves activities to CSV formatted identically to the Google Sheet tab."""
    fieldnames = [
        "ID", "Name", "Team", "Date", "Distance (km)",
        "Effort", "Time (min)", "Pace (min/km)", "Elevation (m)", "Type"
    ]
    with open(filepath, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for act in activities:
            writer.writerow({
                "ID": act.get("unique_id", ""),
                "Name": act.get("first_name", ""),
                "Team": act.get("team", ""),
                "Date": act.get("date", ""),
                "Distance (km)": act.get("distance_km", 0),
                "Effort": act.get("effective_distance_km", 0),
                "Time (min)": act.get("duration_min", 0),
                "Pace (min/km)": act.get("pace", 0),
                "Elevation (m)": act.get("elevation", 0),
                "Type": act.get("activity_type", "Workout")
            })
    logger.info(f"Saved {len(activities)} activities to {filepath}")


def run_scrape_cycle(
    session_cookie: Optional[str] = None,
    output_file: Optional[str] = None,
    club_id: Optional[str] = None
) -> int:
    """Executes a single scrape, deduplication, local save / sheet update, and notification cycle."""
    logger.info("Starting Strava scraping cycle...")

    cookie = session_cookie or STRAVA_SESSION_COOKIE
    if not cookie:
        logger.error(
            "No STRAVA_SESSION_COOKIE provided! Please provide it via:\n"
            "  1. --cookie argument (e.g. --cookie \"<your_session_cookie>\")\n"
            "  2. STRAVA_SESSION_COOKIE environment variable\n"
            "  3. .env file in the strava_dashboard root\n\n"
            "To get your cookie from Chrome: Inspect -> Application -> Cookies -> https://www.strava.com -> _strava4_session"
        )
        return 0

    scraper = StravaClubScraper(club_id=club_id, session_cookie=cookie)
    sheet_sync = SheetSync()
    discord_notifier = DiscordNotifier()

    # 1. Fetch existing activity IDs from Google Sheet (webhook or published CSV)
    existing_ids = sheet_sync.get_existing_ids()
    existing_ids_set = set(str(eid).strip() for eid in existing_ids if eid)

    # 2. Scrape recent club activities from Strava
    scraped_activities = scraper.fetch_recent_activities()
    if not scraped_activities:
        logger.info("No activities returned from Strava club feed.")
        return 0

    # 3. Deduplicate by exact unique_id matching
    new_activities = []
    seen_ids = set()

    for act in scraped_activities:
        uid = act["unique_id"]
        if uid in existing_ids_set:
            logger.info(f"Duplicate (already in sheet): {uid}")
        elif uid in seen_ids:
            logger.info(f"Duplicate in current batch: {uid}")
        else:
            logger.info(f"✨ NEW activity detected: {uid}")
            new_activities.append(act)
            seen_ids.add(uid)

    logger.info(f"Found {len(new_activities)} new activities (out of {len(scraped_activities)} scraped).")

    # 4. Save newly found activities to local CSV if specified or by default
    if output_file or not sheet_sync.webhook_url:
        out_path = output_file or "new_activities.csv"
        if new_activities:
            save_activities_to_csv(new_activities, out_path)
            print("\n" + "=" * 80)
            print(f"  NEW ACTIVITIES SUMMARY ({len(new_activities)} items)")
            print("=" * 80)
            for a in new_activities:
                print(f"  • {a['date']} | {a['first_name']:<10} ({a['team']:<6}) | "
                      f"{a['activity_type']:<10} | {a['distance_km']:>5.2f} km | "
                      f"{a['effective_distance_km']:>5.2f} pts | {a['title']}")
            print("=" * 80 + "\n")
        else:
            logger.info("All scraped activities are already present in the Google Sheet.")

    if not new_activities:
        return 0

    # 5. Append new activities to Google Sheet if webhook configured
    if sheet_sync.webhook_url:
        added_count, added_ids = sheet_sync.append_activities(new_activities)
        if added_count > 0:
            if added_ids:
                activities_to_notify = [act for act in new_activities if act["unique_id"] in added_ids]
            else:
                activities_to_notify = new_activities[:added_count]
            logger.info(f"Sending Discord notifications for {len(activities_to_notify)} appended activities...")
            discord_notifier.send_activity_notifications(activities_to_notify)
        else:
            logger.info("0 activities added to Google Sheet. Skipping Discord notifications.")
        logger.info(f"Scrape cycle complete. Added {added_count} items to Google Sheet.")
        return added_count
    else:
        logger.info(
            f"Local scrape complete. Found {len(new_activities)} new activities. "
            f"(SHEET_WEBHOOK_URL not configured, saved locally to {output_file or 'new_activities.csv'})"
        )
        return len(new_activities)


def main():
    parser = argparse.ArgumentParser(description="Strava Club Activity Scraper Service")
    parser.add_argument("--once", action="store_true", help="Run a single scrape cycle and exit")
    parser.add_argument("--cookie", "-c", type=str, default="", help="Strava _strava4_session cookie value")
    parser.add_argument("--output", "-o", type=str, default="new_activities.csv", help="Output CSV path for new activities")
    parser.add_argument("--club-id", type=str, default=STRAVA_CLUB_ID, help="Strava Club ID (default: 1346373)")
    args = parser.parse_args()

    logger.info("=== Strava Club Scraper Service Initialized ===")

    # Always default to running once when executed via CLI directly unless polling requested
    if args.once or args.cookie or args.output:
        run_scrape_cycle(session_cookie=args.cookie, output_file=args.output, club_id=args.club_id)
        logger.info("Run complete. Exiting.")
        return

    interval_sec = max(POLL_INTERVAL_MINUTES, 5) * 60
    logger.info(f"Starting continuous polling loop (interval: {POLL_INTERVAL_MINUTES} minutes)...")

    while True:
        try:
            run_scrape_cycle(session_cookie=args.cookie, output_file=args.output, club_id=args.club_id)
        except Exception as e:
            logger.error(f"Unexpected error during scrape cycle: {e}", exc_info=True)

        logger.info(f"Sleeping for {POLL_INTERVAL_MINUTES} minutes until next check...")
        time.sleep(interval_sec)


if __name__ == "__main__":
    main()
