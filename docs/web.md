Reference for editing, running, and verifying `web/` and `wrangler.jsonc`.

## Local Run & Verification

- **Dev server**: `cd web && npm run dev` serves `http://127.0.0.1:5173/` with Vite `/api/sheet` middleware mirroring production.
- **Verification gate**: Run `cd web && npm run build` (`tsc --noEmit && vite build`). For UI, layout, or chart changes, verify modified views in a browser at desktop (`1280px`) and mobile (`375px`) in both dark and light modes. Done means exit code `0` with zero TypeScript, console, or layout errors.

## Cloudflare Workers & Data Proxy

- **Deployment config**: Root `wrangler.jsonc` deploys `web/dist` as static assets with `run_worker_first: ["/api/*"]`, so only `/api/*` invokes `web/worker/index.ts`. Build command: `cd web && npm ci && npm run build`; deploy command: `npx wrangler deploy`.
- **Sheet proxy**: `/api/sheet` edge-caches the published Google Sheet CSV for 5 minutes (`?refresh=1` bypasses cache) and falls back to `web/public/data-2026.csv`.
- **404 handling**: Keep `not_found_handling: "single-page-application"` omitted from `wrangler.jsonc`. Routing uses URL hashes, and missing optional assets like `/territory-sample.json` must return HTTP `404` (checked by `loadTerritorySample()`).

## Data & Rendering Constraints

- **Sheet edge cases**: `WeightTraining`, `Elliptical`, and `StairStepper` log `0.0` `Effort` — filter `effort > 0` in effort breakdowns. `Jinchien` has 1 activity — handle singular rivals, streaks, and summaries.
- **Themes**: The pre-paint `<script>` in `web/index.html` and `App.tsx` follow `prefers-color-scheme` until toggled manually (`localStorage`).
- **Maps (`JourneyMap`, `TerritoryView`)**: Keep `DISTANCE_LANDMARKS` in the Eastern Hemisphere (`lon > 0`) so great-circle arcs from Auckland stay unwrapped across the antimeridian. Render Territory strictly in 2D using 4-tier `visitTier` color/opacity ramps (MapLibre rejects data expressions on `fill-extrusion-opacity`). Anchor default Territory bounds to Auckland so overseas trips do not pull the initial viewport away.
- **Territory sample data**: Generate locally with `python scraper/fetch_territory_sample.py` and `node web/scripts/convert-h3.mjs` into gitignored `web/public/territory-sample.json`. Discard raw `latlng` streams in memory after H3 conversion; the live site displays an empty state on `404` until hosted data is wired up.

## Visual & Copy Conventions

- **Copy**: Use plain, concrete wording directly from metrics. Keep UI text emoji-free and skip filler subtitles, badges, or editorial framing.
- **Colors & numerals**: Reserve `TEAM_COLORS` (`Srikar` orange, `Ravi` blue) strictly for team identity; use `ATHLETE_PALETTE` or neutral accents for non-team encodings and show team identity once per card or row. Apply `tabular-nums` to aligned metrics.

## 2027 Season Rollover

`COMPETITION_YEAR`, `COMPETITION_START`, `COMPETITION_END`, and `GROUP_DISTANCE_GOAL` (`web/src/lib/constants.ts`) assume a single 2026 season. Parameterize dates, goals, and rosters by season when 2027 teams are drafted.
