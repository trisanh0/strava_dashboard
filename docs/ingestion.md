Reference for scraping, Google Sheet syncing, Discord alerts, and team/multiplier config (`scraper/`, `apps_script/`, `.github/workflows/`).

## Active Pipeline vs. Legacy Files

- **Hourly scrape**: `.github/workflows/strava-scraper.yml` runs `python scraper/main.py --once` using `STRAVA_SESSION_COOKIE`.
- **Sync & alerts**: `SheetSync` (`scraper/sheet_sync.py`) reads existing IDs from `apps_script/webhook.js` (`doGet?action=get_ids`, falling back to the published CSV), posts new rows via `doPost`, and sends Discord notifications (`scraper/discord_notifier.py`) only for `addedIds` confirmed by the webhook.
- **Apps Script status**: `apps_script/webhook.js` is the active Sheet receiver; `apps_script/main.js` and `apps_script/auth.js` belong to the retired Apps Script OAuth poller.

## Config Sync & Manual Deployment

- **Dual config**: `TEAMS`, `MULTIPLIERS`, `SPECIAL_MULTIPLIERS`, and `DISCORD_IDS` live in both `scraper/config.py` and `apps_script/config.js`; keep both files in sync when rosters or rules change.
- **Two deploy paths**: Pushing to `main` updates the GitHub Actions scraper automatically, whereas changes to `apps_script/*.js` must be manually pasted into the Google Sheet's Apps Script editor and redeployed as a Web App.

## Deduplication & Local Runs

- **Activity ID format**: Deduplication matches Column A (`ID`) in the `Data` sheet by exact string equality on `unique_id` (`{athlete_key}_{dist_meters}_{duration_sec}_{title}` with spaces replaced by `_`). Preserve this formula so existing activities are skipped cleanly.
- **Dry local runs**: Running `python scraper/main.py --once` locally without `SHEET_WEBHOOK_URL` writes discovered rows to gitignored `new_activities.csv` without mutating the sheet or posting to Discord.
