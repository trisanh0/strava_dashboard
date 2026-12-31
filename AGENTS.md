Scheduled GitHub Actions (`scraper/main.py --once`) scrapes the Strava club feed, appends rows to Google Sheets via `apps_script/webhook.js`, syncs GPS polylines to Cloudflare D1 (`/api/routes/ingest`), and posts team-colored Discord embeds with rendered route maps. Cloudflare Workers serves the primary React dashboard (`web/`) from that Sheet (`/api/sheet`) and D1 (`/api/routes`); both `scraper/` and `web/` read repo-root `seasons.json`. Legacy `streamlit_dashboard/` remains deployed on Streamlit Community Cloud until retired.

## Guides

- **Web app & routes API (`web/`, `wrangler.jsonc`, `db/`, `seasons.json`)**: read [docs/web.md](docs/web.md).
- **Ingestion, route sync & Discord (`scraper/`, `apps_script/`, `.github/workflows/`, `tests/`, `seasons.json`)**: read [docs/ingestion.md](docs/ingestion.md).
- **Legacy Streamlit (`streamlit_dashboard/`)**: read [docs/streamlit.md](docs/streamlit.md).

## Repo Rules

- **Git & deployment**: Commit locally with Conventional Commits (`feat`, `fix`, `style`, `refactor`, `docs`). Wait for explicit user approval before pushing to `origin/main` — pushing triggers immediate Cloudflare Workers and Streamlit Community Cloud redeploys.
- **Timezone**: Use `Pacific/Auckland` (`getNzToday()` in `web/src/lib/data.ts`, `get_nz_today()` in `streamlit_dashboard/`, `ZoneInfo("Pacific/Auckland")` in `scraper/`) for dates, streaks, and month boundaries.
- **Privacy & gitignored files**: Keep raw GPS coordinates, `web/public/routes-*.json`, `web/public/territory-sample.json`, and `scraper/.backfill_*.json*` out of git (`.gitignore` also excludes `.env`, `*.toml`, and `new_activities.csv`).
