import argparse
import csv
import logging
import os
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

# Ensure project root is in sys.path
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from scraper.config import (
    ALERT_WEBHOOK_URL,
    POLL_INTERVAL_MINUTES,
    ROUTES_INGEST_TOKEN,
    ROUTES_INGEST_URL,
    STRAVA_CLUB_ID,
    STRAVA_SESSION_COOKIE,
)
from scraper.discord_notifier import DiscordNotifier, send_failure_alert
from scraper.routes_sync import sync_new_activity_routes
from scraper.sheet_sync import SheetSync, SheetSyncError
from scraper.strava import StravaAuthError, StravaClubScraper, StravaFetchError

EXIT_OK = 0
EXIT_ERROR = 1
EXIT_AUTH_ERROR = 2

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    handlers=[logging.StreamHandler(sys.stdout)],
)
logger = logging.getLogger("strava_scraper")


def save_activities_to_csv(activities: List[Dict[str, Any]], filepath: str) -> None:
    """Saves activities to CSV formatted identically to the Google Sheet tab."""
    fieldnames = [
        "ID", "Name", "Team", "Date", "Distance (km)",
        "Effort", "Time (min)", "Pace (min/km)", "Elevation (m)", "Type",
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
                "Type": act.get("activity_type", "Workout"),
            })
    logger.info(f"Saved {len(activities)} activities to {filepath}")


def _print_activity_summary(activities: List[Dict[str, Any]], header: str) -> None:
    print("\n" + "=" * 80)
    print(f"  {header} ({len(activities)} items)")
    print("=" * 80)
    for a in activities:
        print(
            f"  • {a['date']} | {a['first_name']:<10} ({a['team']:<6}) | "
            f"{a['activity_type']:<10} | {a['distance_km']:>5.2f} km | "
            f"{a['effective_distance_km']:>5.2f} pts | {a['title']}"
        )
    print("=" * 80 + "\n")


def _write_step_summary(result: Dict[str, Any]) -> None:
    """Writes a concise Markdown summary to GITHUB_STEP_SUMMARY when running in GitHub Actions."""
    summary_path = os.getenv("GITHUB_STEP_SUMMARY", "").strip()
    if not summary_path:
        return

    mode = "Dry Run" if result["dry_run"] else "Live Sync"
    status = result["status"]
    lines = [
        f"## Strava Club Scraper ({mode}) — {status}",
        "",
        f"- **Exit code**: `{result['exit_code']}`",
        f"- **Scraped from feed**: `{result['scraped_count']}`",
        f"- **Existing in sheet**: `{result['existing_count']}`",
        f"- **New activities found**: `{len(result['new_activities'])}`",
    ]

    if not result["dry_run"] and result["exit_code"] == EXIT_OK:
        lines.append(f"- **Appended to sheet**: `{result['added_count']}`")
        lines.append(f"- **Discord sent / failed**: `{result['discord_sent']}` / `{result['discord_failed']}`")
        if (
            ROUTES_INGEST_URL and ROUTES_INGEST_TOKEN
        ) or result.get("routes_synced") or result.get("routes_skipped") or result.get("routes_failed"):
            lines.append(
                f"- **Routes synced / skipped / failed**: "
                f"`{result.get('routes_synced', 0)}` / "
                f"`{result.get('routes_skipped', 0)}` / "
                f"`{result.get('routes_failed', 0)}`"
            )

    if result["error_message"]:
        lines.extend([
            "",
            f"### Error",
            f"```text\n{result['error_message']}\n```",
        ])
        if result["remediation"]:
            lines.append(f"**Next step**: {result['remediation']}")

    new_acts = result["new_activities"]
    if new_acts:
        heading = "### Would Append (Dry Run)" if result["dry_run"] else "### New Activities"
        lines.extend([
            "",
            heading,
            "",
            "| Date | Athlete | Team | Type | Distance | Effort | Title |",
            "| :--- | :--- | :--- | :--- | ---: | ---: | :--- |",
        ])
        for a in new_acts[:30]:
            title = str(a.get("title", "")).replace("|", "\\|")
            lines.append(
                f"| {a['date']} | {a['first_name']} | {a['team']} | {a['activity_type']} "
                f"| {a['distance_km']:.2f} km | {a['effective_distance_km']:.2f} | {title} |"
            )
        if len(new_acts) > 30:
            lines.append(f"\n*...and {len(new_acts) - 30} more.*")

    try:
        with open(summary_path, "a", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n\n")
    except Exception as e:
        logger.warning(f"Failed to write GITHUB_STEP_SUMMARY: {e}")


def _github_run_url() -> str:
    server = os.getenv("GITHUB_SERVER_URL", "").strip().rstrip("/")
    repo = os.getenv("GITHUB_REPOSITORY", "").strip()
    run_id = os.getenv("GITHUB_RUN_ID", "").strip()
    if server and repo and run_id:
        return f"{server}/{repo}/actions/runs/{run_id}"
    return ""


def run_scrape_cycle(
    session_cookie: Optional[str] = None,
    output_file: Optional[str] = None,
    club_id: Optional[str] = None,
    dry_run: bool = False,
) -> Dict[str, Any]:
    """Executes a single scrape, deduplication, sync, and notification cycle.
    Returns a structured result dict with exit_code (0=OK, 1=error, 2=auth/config error).
    """
    logger.info(f"Starting Strava scraping cycle (dry_run={dry_run})...")

    result: Dict[str, Any] = {
        "status": "FAILED",
        "exit_code": EXIT_ERROR,
        "dry_run": dry_run,
        "scraped_count": 0,
        "existing_count": 0,
        "new_activities": [],
        "added_count": 0,
        "discord_sent": 0,
        "discord_failed": 0,
        "routes_synced": 0,
        "routes_skipped": 0,
        "routes_failed": 0,
        "error_message": "",
        "remediation": "",
    }

    cookie = (session_cookie or STRAVA_SESSION_COOKIE or "").strip()
    if not cookie:
        msg = (
            "No STRAVA_SESSION_COOKIE provided. Set it via GitHub Actions secret "
            "STRAVA_SESSION_COOKIE, .env, or --cookie."
        )
        logger.error(msg)
        result.update(
            status="AUTH_ERROR",
            exit_code=EXIT_AUTH_ERROR,
            error_message=msg,
            remediation="Copy `_strava4_session` from Strava browser cookies and update the `STRAVA_SESSION_COOKIE` secret.",
        )
        _write_step_summary(result)
        return result

    sheet_sync = SheetSync()
    if os.getenv("GITHUB_ACTIONS") == "true" and not dry_run and not sheet_sync.webhook_url:
        msg = "SHEET_WEBHOOK_URL secret is not configured in GitHub Actions."
        logger.error(msg)
        result.update(
            status="CONFIG_ERROR",
            exit_code=EXIT_AUTH_ERROR,
            error_message=msg,
            remediation="Add the Apps Script Web App `/exec` URL to the `SHEET_WEBHOOK_URL` repository secret.",
        )
        _write_step_summary(result)
        return result

    scraper = StravaClubScraper(club_id=club_id, session_cookie=cookie)
    discord_notifier = DiscordNotifier()

    try:
        # 1. Fetch existing activity IDs from Google Sheet (webhook or published CSV)
        existing_ids = sheet_sync.get_existing_ids()
        existing_ids_set = {str(eid).strip() for eid in existing_ids if eid}
        result["existing_count"] = len(existing_ids_set)

        # 2. Scrape recent club activities from Strava
        scraped_activities = scraper.fetch_recent_activities()
        result["scraped_count"] = len(scraped_activities)

    except StravaAuthError as e:
        logger.error(str(e))
        result.update(
            status="AUTH_ERROR",
            exit_code=EXIT_AUTH_ERROR,
            error_message=str(e),
            remediation="Copy a fresh `_strava4_session` cookie from Strava and update the `STRAVA_SESSION_COOKIE` secret.",
        )
        _write_step_summary(result)
        return result
    except StravaFetchError as e:
        logger.error(str(e))
        remediation = (
            "If Strava returned HTTP 403 from GitHub's datacenter IP, switch to a local macOS launchd job running `run_scrape.sh --once`."
            if "403" in str(e)
            else "Inspect the HTTP statuses above; Strava may be down or its club feed markup may have changed."
        )
        result.update(
            status="FETCH_ERROR",
            exit_code=EXIT_ERROR,
            error_message=str(e),
            remediation=remediation,
        )
        _write_step_summary(result)
        return result
    except SheetSyncError as e:
        logger.error(str(e))
        is_auth = "unauthorized" in str(e).lower()
        result.update(
            status="AUTH_ERROR" if is_auth else "SYNC_ERROR",
            exit_code=EXIT_AUTH_ERROR if is_auth else EXIT_ERROR,
            error_message=str(e),
            remediation=(
                "Verify `WEBHOOK_SECRET_KEY` matches Apps Script Script Properties."
                if is_auth
                else "Verify `SHEET_WEBHOOK_URL` and the published Google Sheet CSV are reachable."
            ),
        )
        _write_step_summary(result)
        return result

    # 3. Deduplicate by exact unique_id matching
    new_activities: List[Dict[str, Any]] = []
    seen_ids = set()

    for act in scraped_activities:
        uid = act["unique_id"]
        if uid in existing_ids_set:
            logger.info(f"Duplicate (already in sheet): {uid}")
        elif uid in seen_ids:
            logger.info(f"Duplicate in current batch: {uid}")
        else:
            logger.info(f"NEW activity detected: {uid}")
            new_activities.append(act)
            seen_ids.add(uid)

    result["new_activities"] = new_activities
    logger.info(f"Found {len(new_activities)} new activities (out of {len(scraped_activities)} scraped).")

    # 4. Dry-run mode: report only, never mutate Sheet or post to Discord
    if dry_run:
        if output_file and new_activities:
            save_activities_to_csv(new_activities, output_file)
        if new_activities:
            _print_activity_summary(new_activities, "DRY RUN — WOULD APPEND")
        else:
            logger.info("Dry run complete: all scraped activities are already present in the Google Sheet.")
        result.update(status="OK (DRY RUN)", exit_code=EXIT_OK)
        _write_step_summary(result)
        return result

    # 5. Save to local CSV when explicitly requested or when running locally without webhook
    if output_file or not sheet_sync.webhook_url:
        out_path = output_file or "new_activities.csv"
        if new_activities:
            save_activities_to_csv(new_activities, out_path)
            _print_activity_summary(new_activities, "NEW ACTIVITIES SUMMARY")
        else:
            logger.info("All scraped activities are already present in the Google Sheet.")

    if not new_activities:
        result.update(status="OK", exit_code=EXIT_OK)
        _write_step_summary(result)
        return result

    # 6. Append new activities to Google Sheet if webhook configured
    if sheet_sync.webhook_url:
        try:
            added_count, added_ids = sheet_sync.append_activities(new_activities)
        except SheetSyncError as e:
            logger.error(str(e))
            is_auth = "unauthorized" in str(e).lower()
            result.update(
                status="AUTH_ERROR" if is_auth else "SYNC_ERROR",
                exit_code=EXIT_AUTH_ERROR if is_auth else EXIT_ERROR,
                error_message=str(e),
                remediation=(
                    "Verify `WEBHOOK_SECRET_KEY` matches Apps Script Script Properties."
                    if is_auth
                    else "Check the Apps Script deployment logs and `SHEET_WEBHOOK_URL`."
                ),
            )
            _write_step_summary(result)
            return result

        result["added_count"] = added_count
        if added_count > 0:
            if added_ids:
                activities_to_notify = [act for act in new_activities if act["unique_id"] in added_ids]
            else:
                activities_to_notify = new_activities[:added_count]
            if ROUTES_INGEST_URL and ROUTES_INGEST_TOKEN:
                try:
                    logger.info(f"Syncing GPS routes for {len(activities_to_notify)} appended activities...")
                    route_res = sync_new_activity_routes(
                        scraper,
                        activities_to_notify,
                        ingest_url=ROUTES_INGEST_URL,
                        token=ROUTES_INGEST_TOKEN,
                    )
                    result["routes_synced"] = route_res["uploaded"]
                    result["routes_skipped"] = route_res["skipped"]
                    result["routes_failed"] = len(route_res["errors"])
                    routes_by_id = route_res.get("routes_by_id") or {}
                    for act in activities_to_notify:
                        aid = str(act.get("activity_id") or "").strip()
                        if aid and aid in routes_by_id:
                            act["route_poly"] = routes_by_id[aid]
                    if route_res["errors"]:
                        logger.warning(
                            f"Route sync had {len(route_res['errors'])} error(s) "
                            "(non-blocking; Sheet/Discord sync succeeded)."
                        )
                except Exception as exc:
                    result["routes_failed"] = 1
                    logger.warning(
                        f"Route sync failed unexpectedly (non-blocking; Sheet/Discord sync succeeded): {exc}"
                    )

            logger.info(f"Sending Discord notifications for {len(activities_to_notify)} appended activities...")
            sent, failed = discord_notifier.send_activity_notifications(activities_to_notify)
            result["discord_sent"] = sent
            result["discord_failed"] = failed
            if failed > 0:
                logger.warning(f"{failed} Discord notification(s) failed to send (rows were already appended to Sheet).")
        else:
            logger.info("0 activities added to Google Sheet. Skipping Discord notifications.")
        logger.info(f"Scrape cycle complete. Added {added_count} items to Google Sheet.")
    else:
        logger.info(
            f"Local scrape complete. Found {len(new_activities)} new activities. "
            f"(SHEET_WEBHOOK_URL not configured, saved locally to {output_file or 'new_activities.csv'})"
        )

    result.update(status="OK", exit_code=EXIT_OK)
    _write_step_summary(result)
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description="Strava Club Activity Scraper Service")
    parser.add_argument("--once", action="store_true", help="Run a single scrape cycle and exit")
    parser.add_argument("--dry-run", action="store_true", help="Scrape and deduplicate without writing to Google Sheets or Discord")
    parser.add_argument("--cookie", "-c", type=str, default="", help="Strava _strava4_session cookie value")
    parser.add_argument("--output", "-o", type=str, default=None, help="Optional CSV output path for new activities")
    parser.add_argument("--club-id", type=str, default=STRAVA_CLUB_ID, help="Strava Club ID (default: 1346373)")
    args = parser.parse_args()

    logger.info("=== Strava Club Scraper Service Initialized ===")

    if args.once or args.cookie or args.output or args.dry_run:
        result = run_scrape_cycle(
            session_cookie=args.cookie,
            output_file=args.output,
            club_id=args.club_id,
            dry_run=args.dry_run,
        )
        if result["exit_code"] != EXIT_OK:
            send_failure_alert(
                ALERT_WEBHOOK_URL,
                title=f"Strava Scraper Failed ({result['status']})",
                details=f"{result['error_message']}\n\n{result['remediation']}".strip(),
                run_url=_github_run_url(),
            )
            logger.error(f"Run failed with exit code {result['exit_code']}.")
            sys.exit(result["exit_code"])
        logger.info("Run complete. Exiting.")
        return

    interval_sec = max(POLL_INTERVAL_MINUTES, 5) * 60
    logger.info(f"Starting continuous polling loop (interval: {POLL_INTERVAL_MINUTES} minutes)...")

    while True:
        try:
            result = run_scrape_cycle(
                session_cookie=args.cookie,
                output_file=args.output,
                club_id=args.club_id,
            )
            if result["exit_code"] != EXIT_OK:
                send_failure_alert(
                    ALERT_WEBHOOK_URL,
                    title=f"Strava Scraper Failed ({result['status']})",
                    details=f"{result['error_message']}\n\n{result['remediation']}".strip(),
                )
        except Exception as e:
            logger.error(f"Unexpected error during scrape cycle: {e}", exc_info=True)

        logger.info(f"Sleeping for {POLL_INTERVAL_MINUTES} minutes until next check...")
        time.sleep(interval_sec)


if __name__ == "__main__":
    main()
