Reference for editing, running, and verifying `web/` and `wrangler.jsonc`.

## Local Run & Verification

- **Dev server**: `cd web && npm run dev` serves `http://127.0.0.1:5173/` with Vite `/api/sheet` and `/api/routes` middleware mirroring production.
- **Verification gate**: Run `cd web && npm run build` (`tsc --noEmit && vite build`). For UI, layout, or chart changes, verify modified views in a browser at desktop (`1280px`) and mobile (`375px`) in both dark and light modes. Done means exit code `0` with zero TypeScript, console, or layout errors.

## Cloudflare Workers & Data Proxy

- **Deployment config**: Root `wrangler.jsonc` deploys `web/dist` as static assets with `run_worker_first: ["/api/*"]`, so only `/api/*` invokes `web/worker/index.ts`. Build command: `cd web && npm ci && npm run build`; deploy command: `npx wrangler deploy`.
- **Sheet proxy**: `/api/sheet` edge-caches the published Google Sheet CSV for 5 minutes (`?refresh=1` bypasses cache) and falls back to `web/public/data-2026.csv`.
- **Routes API (D1)**: `/api/routes?year=YYYY` (defaults to `defaultYear` in `seasons.json`) reads active rows (`deleted_at IS NULL`) from D1 binding `DB` (`db/migrations/0001_create_routes.sql`), edge-caches for 5 minutes (`X-Data-Source: d1 | cache`, `?refresh=1` bypasses cache), and returns `404` when unbound or empty. `/api/routes?year=all` returns all active routes across seasons (for All-Time Heatmap and Fog of World), edge-cached under `routes-v1-all`. `POST /api/routes/ingest` requires `Authorization: Bearer <ROUTES_INGEST_TOKEN>`, upserts up to 250 routes per batch without overwriting `deleted_at`, and purges the edge cache for affected years plus `all`.
- **404 handling**: Keep `not_found_handling: "single-page-application"` omitted from `wrangler.jsonc`. Routing uses URL hashes, and missing optional assets like `/territory-sample.json` must return HTTP `404` (checked by `loadTerritoryData()`).

## Data & Rendering Constraints

- **Sheet edge cases**: `WeightTraining`, `Elliptical`, and `StairStepper` log `0.0` `Effort` — filter `effort > 0` in effort breakdowns. `Jinchien` has 1 activity — handle singular rivals, streaks, and summaries.
- **Themes**: The pre-paint `<script>` in `web/index.html` and `App.tsx` follow `prefers-color-scheme` until toggled manually (`localStorage`).
- **Maps (`JourneyMap`, `TerritoryView`)**: Keep `DISTANCE_LANDMARKS` in the Eastern Hemisphere (`lon > 0`) so great-circle arcs from Auckland stay unwrapped across the antimeridian. Render Territory strictly in 2D using 4-tier `visitTier` color/opacity ramps (MapLibre rejects data expressions on `fill-extrusion-opacity`). Anchor default Territory bounds to Auckland so overseas trips do not pull the initial viewport away. Keep `TerritoryHexProperties` flat primitives (MapLibre stringifies nested objects in hover events), and guard `setPaintProperty`/`setLayoutProperty` calls with `map.isStyleLoaded()`.
- **Territory data**: `loadLightRoutes(year, ...)` (`web/src/lib/polyline.ts`) and `loadTerritoryData(year, ...)` (`web/src/lib/territory.ts`) prefer `/api/routes?year=YYYY`, falling back to `routesFallback` / gitignored `web/public/routes-{year}.json` (and legacy `web/public/territory-sample.json` only for `2026`). Keep `h3-js` and `maplibre-gl` out of `polyline.ts` so they stay in lazy Territory chunks.
- **Root `seasons.json` import**: Keep `server.fs.allow: [".."]` in `web/vite.config.ts` and `"resolveJsonModule": true` in `web/tsconfig.json` so Vite and TypeScript bundle repo-root `seasons.json`.

## Visual & Copy Conventions

- **Copy**: Use plain, concrete wording directly from metrics. Keep UI text emoji-free and skip filler subtitles, badges, or editorial framing.
- **Colors & numerals**: Reserve team colors (from `seasons.json` via `web/src/lib/seasons.ts`) strictly for team identity; use `ATHLETE_PALETTE` or neutral accents for non-team encodings and show team identity once per card or row. Apply `tabular-nums` to aligned metrics.

## Multi-Season Config (`seasons.json`)

Season dates, goals, team definitions (IDs, labels, colors, 4-step matrix/map ramps, rosters), multipliers, time-based rates, and pace/cap rules live in repo-root `seasons.json` and are loaded through `web/src/lib/seasons.ts`. The active season auto-selects from `getActiveSeasonYear(todayStr)` in `Pacific/Auckland` (falling back to `defaultYear`), `reviewYear` drives the `YYYY in Review` tab (`#replay`), and seasons with fewer than 2 teams render in pre-draft individual mode (`isTeamSeason()`). Adding a new season is a single JSON entry — no view or chart edits required.
