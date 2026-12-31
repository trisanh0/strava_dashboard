[![Strava Club Scraper](https://github.com/trisanh0/strava_dashboard/actions/workflows/strava-scraper.yml/badge.svg)](https://github.com/trisanh0/strava_dashboard/actions/workflows/strava-scraper.yml)

# Sleep Comp Fitness Comp

Multi-season Strava fitness competition tracker and dashboard for Sleep Comp.

## Architecture

- **Scraper (`scraper/`, `apps_script/webhook.js`, `.github/workflows/strava-scraper.yml`)**: Scheduled GitHub Actions runs `scraper/main.py --once` every 30 minutes during NZ daytime and every 2 hours overnight to scrape the Strava club feed, append new activities to Google Sheets via `apps_script/webhook.js`, sync `3 m` RDP GPS polylines to Cloudflare D1 (`/api/routes/ingest`), and post team-colored Discord embeds with rendered dark-mode route mini-maps (`scraper/route_map.py`).
- **Web App (`web/`, `wrangler.jsonc`, `db/`)**: Primary React dashboard deployed on Cloudflare Workers at `https://strava-dashboard.trisanhuynh.workers.dev` with Home, Overview, Map (seasonal Territory + all-time Heatmap and Fog of World), Head-to-Head, Activities, and `2026 in Review` views. Proxies the published Google Sheet CSV via edge-cached `/api/sheet` and serves GPS routes from D1 via `/api/routes?year=YYYY|all`.
- **Archive**: Legacy 2026 Streamlit dashboard is preserved under git tag `archive/streamlit-2026`.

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

- **Shared season config (`seasons.json`)**: Repo-root `seasons.json` is the single source of truth for season dates, group distance goals, team IDs/labels/colors/rosters, sport multipliers, optional `timeBasedMultipliers`, and `paceRules` (`global` and `byAthlete`, with optional `maxEffortPerHour` cap). It is read directly by both `scraper/` and `web/`. The web app auto-selects the active season from `Pacific/Auckland` via `getActiveSeasonYear()` (falling back to `defaultYear`), uses `reviewYear` for the `YYYY in Review` tab, and renders seasons with fewer than 2 teams in pre-draft individual mode.
- **Discord metadata**: `DISCORD_IDS` and activity notification phrases live in `scraper/config.py`.
- **Apps Script**: The active `apps_script/webhook.js` receiver only appends pre-computed rows sent by Python and does **not** read `apps_script/config.js` — roster, color, and multiplier updates require no manual Apps Script redeploy.

## Deployment

- **Cloudflare Workers**: Auto-deploys on push to `main` using root `wrangler.jsonc` (build: `cd web && npm ci && npm run build`, deploy: `npx wrangler deploy`).
- **GitHub Actions**: Runs `.github/workflows/strava-scraper.yml` every 30 minutes during NZ daytime (`13,43 17-23,0-10 * * *`) and every 2 hours overnight (`13 12,14,16 * * *`) using repository secrets (`STRAVA_SESSION_COOKIE`, `SHEET_WEBHOOK_URL`, `DISCORD_WEBHOOK_URL`, `WEBHOOK_SECRET_KEY`, `ROUTES_INGEST_TOKEN`, and optional `ALERT_WEBHOOK_URL`) and variables (`STRAVA_CLUB_ID`, `ROUTES_INGEST_URL`). Only changes to `apps_script/webhook.js` itself require pasting into the Google Sheet's Apps Script editor and redeploying manually.
