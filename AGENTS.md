Scheduled GitHub Actions (`scraper/main.py --once`) scrapes the Strava club feed, appends rows to Google Sheets via `apps_script/webhook.js`, and posts Discord alerts. Streamlit Community Cloud serves `streamlit_dashboard/` from that Sheet's published CSV. (`README.md` describes retired Apps Script Strava polling and Gemini commentary; follow this guide instead.)

## Guides

- **Dashboard work, local runs, charts, metrics, or UI verification (`streamlit_dashboard/`)**: read [docs/dashboard.md](docs/dashboard.md).
- **Scraping, Google Sheet sync, Discord alerts, or roster/multiplier edits (`scraper/`, `apps_script/`, `.github/workflows/`)**: read [docs/ingestion.md](docs/ingestion.md).

## Repo Rules

- **Git & deployment**: Commit locally with Conventional Commits (`feat`, `fix`, `style`, `refactor`, `docs`). Wait for explicit user approval before pushing to `origin/main` — pushing to `main` triggers an immediate Streamlit Community Cloud redeploy.
- **Timezone**: Use `Pacific/Auckland` (`get_nz_today()` in the dashboard) for dates, streaks, and month boundaries.
- **Gitignored files**: `.gitignore` excludes `*.toml` (including `.streamlit/config.toml` and `secrets.toml`), `.env`, `new_activities.csv`, and `PROTOTYPE_*.html`.
