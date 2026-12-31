Reference for scraping, Google Sheet syncing, Discord alerts, and team/multiplier config (`scraper/`, `apps_script/`, `.github/workflows/`).

## Active Pipeline vs. Legacy Files

- **Scheduled scrape**: `.github/workflows/strava-scraper.yml` runs `python scraper/main.py --once` every 30 minutes during NZ daytime (`13,43 17-23,0-10 * * *`) and every 2 hours overnight (`13 12,14,16 * * *`) using `STRAVA_SESSION_COOKIE`, plus a manual `workflow_dispatch` with a `dry_run` boolean input. GitHub pauses scheduled workflows after 60 days without commits; re-enable it in the Actions tab if paused.
- **Sync & alerts**: `SheetSync` (`scraper/sheet_sync.py`) reads existing IDs from `apps_script/webhook.js` (`doGet?action=get_ids`, falling back to the published CSV) and posts new rows via `doPost`. For `addedIds` confirmed by the webhook, `scraper/main.py` runs non-blocking GPS route sync first (attaching `route_poly` from `routes_by_id`), then `DiscordNotifier` (`scraper/discord_notifier.py`) posts team-colored activity embeds (`DISCORD_WEBHOOK_URL`) with rendered `640×260` Esri dark-canvas route PNGs via `scraper/route_map.py` (`Pillow` in `scraper/requirements.txt`) as `attachment://route.png`, falling back to plain JSON when no GPS route exists. Operational errors go only to optional `ALERT_WEBHOOK_URL`.
- **Apps Script status**: `apps_script/webhook.js` is the active Sheet receiver; `apps_script/main.js` and `apps_script/auth.js` belong to the retired Apps Script OAuth poller.

## Exit Codes & Date Handling

- **Fail-loud exit codes**: `scraper/main.py` exits `0` on success, `1` on fetch/sync errors (including HTTP `403` CloudFront blocks or webhook `success: false`), and `2` on auth/config errors (missing/expired `STRAVA_SESSION_COOKIE`, missing `SHEET_WEBHOOK_URL` in `GITHUB_ACTIONS`, or `Unauthorized` webhook secret).
- **Step summary**: When `GITHUB_STEP_SUMMARY` is set, runs write a Markdown summary with counts, error details, and any new (or dry-run) rows.
- **Timezone & rollover**: `scraper/strava.py` converts timezone-aware ISO dates and relative timestamps to `Pacific/Auckland` (`tzdata` is listed in `scraper/requirements.txt`) so NZ morning runs stay on the correct calendar day. `parse_relative_date()` rolls yearless dates back to `now.year - 1` when parsed more than 1 day in the future (handling Dec/Jan feed rollover).

## Season Config & Deployment

- **Shared `seasons.json`**: `scraper/config.py` reads teams, sport multipliers, optional `timeBasedMultipliers`, and `paceRules` (both `global` and `byAthlete`, with optional `maxEffortPerHour` cap) per activity year from repo-root `seasons.json`, falling back to the latest configured season if an upcoming year is not yet present.
- **No Apps Script redeploy for roster/rule changes**: Pushing to `main` updates the GitHub Actions scraper automatically. The active `apps_script/webhook.js` receiver only appends pre-computed rows posted by Python and does **not** read `apps_script/config.js` (which belongs to the retired `apps_script/main.js` OAuth poller). Only changes to `apps_script/webhook.js` itself require pasting and redeploying in Apps Script.

## Deduplication & Local Runs

- **Activity ID format**: Deduplication matches Column A (`ID`) in the `Data` sheet by exact string equality on `unique_id` (`{athlete_key}_{dist_meters}_{duration_sec}_{title}` with spaces replaced by `_`). Preserve this formula so existing activities are skipped cleanly.
- **Dry & local runs**: Pass `--dry-run` to scrape and deduplicate without writing to Google Sheets, Discord, or `new_activities.csv`. Running locally without `--dry-run` and without `SHEET_WEBHOOK_URL` writes discovered rows to gitignored `new_activities.csv`.
- **Route sync & backfill**: When `ROUTES_INGEST_URL` and `ROUTES_INGEST_TOKEN` are set, `scraper/main.py` calls `scraper/routes_sync.py` after Sheet appends (before Discord alerts) to fetch `3 m` RDP polylines for `addedIds`, POST them to `/api/routes/ingest`, and return `routes_by_id` so Discord embeds attach rendered route maps (non-blocking; failures log and appear in `GITHUB_STEP_SUMMARY` without failing Sheet/Discord sync). For full-year backfills, use `scraper/backfill_routes.py` and `scraper/upload_routes_d1.py`; keep raw GPS data, `web/public/routes-*.json`, and `scraper/.backfill_*.json*` out of git.
- **Territory sample fetch**: `scraper/fetch_territory_sample.py` fetches `/activities/{id}/streams?stream_types[]=latlng` using `STRAVA_SESSION_COOKIE` for local H3 conversion (`web/scripts/convert-h3.mjs`); discard raw GPS coordinates after conversion and keep them out of git.
- **Verification**: Before finishing `scraper/` changes, run unit tests with an interpreter that has `scraper/requirements.txt` installed (in CI: `python -m unittest discover -s tests -v`; locally on this machine: `/opt/homebrew/bin/python3.14 -m unittest discover -s tests -v`). Done means all tests pass.
