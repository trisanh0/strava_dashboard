# Sleep Comp Strava Dashboard

Fitness competition tracker and dashboard for the 2026 Sleep Comp.

## Architecture

- **Scraper (`scraper/`, `apps_script/webhook.js`, `.github/workflows/strava-scraper.yml`)**: Scheduled GitHub Actions runs `scraper/main.py --once` every 2 hours to scrape the Strava club feed, append new activities to Google Sheets via `apps_script/webhook.js`, and post Discord alerts.
- **Web App (`web/`, `wrangler.jsonc`)**: Primary React dashboard deployed on Cloudflare Workers at `https://strava-dashboard.trisanhuynh.workers.dev`. Serves static assets from `web/dist` and proxies the published Google Sheet CSV through an edge-cached `/api/sheet` Worker route with a bundled snapshot fallback.
- **Legacy Streamlit App (`streamlit_dashboard/`)**: Original Python dashboard running on Streamlit Community Cloud in parallel until retired.

## Local Development

- **Web app**:
  ```bash
  cd web && npm install && npm run dev
  ```
- **Scraper tests**:
  ```bash
  python -m unittest discover -s tests -v
  ```
- **Scraper dry run**:
  ```bash
  python scraper/main.py --once --dry-run
  ```

## Configuration

Team rosters, Discord IDs, and effort multipliers are maintained in `scraper/config.py` and `apps_script/config.js` (keep both in sync when rules or teams change).

## Deployment

- **Cloudflare Workers**: Auto-deploys on push to `main` using root `wrangler.jsonc` (build: `cd web && npm ci && npm run build`, deploy: `npx wrangler deploy`).
- **GitHub Actions**: Runs `.github/workflows/strava-scraper.yml` every 2 hours (`0 */2 * * *`) using repository secrets (`STRAVA_SESSION_COOKIE`, `SHEET_WEBHOOK_URL`, `DISCORD_WEBHOOK_URL`, `WEBHOOK_SECRET_KEY`). Changes to `apps_script/*.js` must be pasted into the Google Sheet's Apps Script editor and redeployed manually.
