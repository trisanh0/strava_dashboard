#!/usr/bin/env python3
"""Idempotent bulk uploader for canonical routes-{year}.json -> Cloudflare D1 via Worker ingest."""

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict, List

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scraper.config import ROUTES_INGEST_TOKEN, ROUTES_INGEST_URL
from scraper.routes_sync import upload_routes

DEFAULT_INGEST_URL = "https://strava-dashboard.trisanhuynh.workers.dev/api/routes/ingest"


def main() -> int:
    parser = argparse.ArgumentParser(description="Upload routes JSON into Cloudflare D1 via /api/routes/ingest")
    parser.add_argument(
        "--input",
        type=Path,
        default=REPO_ROOT / "web" / "public" / "routes-2026.json",
        help="Path to canonical routes JSON file (default: web/public/routes-2026.json)",
    )
    parser.add_argument(
        "--url",
        type=str,
        default=ROUTES_INGEST_URL or DEFAULT_INGEST_URL,
        help=f"Ingest endpoint URL (default: {DEFAULT_INGEST_URL})",
    )
    parser.add_argument(
        "--token",
        type=str,
        default=ROUTES_INGEST_TOKEN,
        help="Bearer token for ROUTES_INGEST_TOKEN (default: env ROUTES_INGEST_TOKEN)",
    )
    parser.add_argument(
        "--batch-size",
        type=int,
        default=100,
        help="Number of routes per POST request (max 250, default: 100)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate and report counts without posting to the endpoint",
    )
    args = parser.parse_args()

    if not args.input.exists():
        print(f"Error: input file not found: {args.input}", file=sys.stderr)
        return 1

    try:
        payload: Dict[str, Any] = json.loads(args.input.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        print(f"Error reading {args.input}: {exc}", file=sys.stderr)
        return 1

    activities: List[Dict[str, Any]] = payload.get("activities") or []
    epsilon_m = payload.get("epsilonM", 3.0)
    if not isinstance(activities, list):
        print("Error: expected 'activities' array in input JSON", file=sys.stderr)
        return 1

    for act in activities:
        if isinstance(act, dict) and "epsilonM" not in act:
            act["epsilonM"] = epsilon_m

    print(f"Loaded {len(activities)} routes from {args.input} (epsilonM={epsilon_m})")
    if args.dry_run:
        print(f"Dry run: would upload in batches of {min(max(args.batch_size, 1), 250)} to {args.url}")
        return 0

    token = (args.token or "").strip()
    if not token:
        print("Error: missing ROUTES_INGEST_TOKEN (pass --token or set env var)", file=sys.stderr)
        return 2

    res = upload_routes(
        activities,
        ingest_url=args.url,
        token=token,
        batch_size=args.batch_size,
    )
    print(f"Uploaded {res['uploaded']}/{len(activities)} routes across {res['batches']} batch(es).")
    if res["errors"]:
        for err in res["errors"]:
            print(f"  ERROR: {err}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
