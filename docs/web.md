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
- **Maps (`JourneyMap`, `TerritoryView`)**: Keep `DISTANCE_LANDMARKS` in the Eastern Hemisphere (`lon > 0`) so great-circle arcs from Auckland stay unwrapped across the antimeridian. Render Territory strictly in 2D using 4-tier `visitTier` color/opacity ramps (MapLibre rejects data expressions on `fill-extrusion-opacity`). Anchor default Territory bounds to Auckland so overseas trips do not pull the initial viewport away. Keep `TerritoryHexProperties` flat primitives (MapLibre stringifies nested objects in hover events). Do **not** guard `setPaintProperty`/`setLayoutProperty` or `fitBounds` with `map.isStyleLoaded()` in `TerritoryView` — it returns `false` right after `map.on("load")` and `setData()` while tiles stream; use `readyMap` state plus direct `map.getSource(...)`/`map.getLayer(...)` checks instead.
- **Territory data**: `loadLightRoutes(year, ...)` (`web/src/lib/polyline.ts`) and `loadTerritoryData(year, ...)` (`web/src/lib/territory.ts`) prefer `/api/routes?year=YYYY`, falling back to `routesFallback` / gitignored `web/public/routes-{year}.json` (and legacy `web/public/territory-sample.json` only for `2026`). Keep `h3-js` and `maplibre-gl` out of `polyline.ts` so they stay in lazy Territory chunks.
- **Root `seasons.json` import**: Keep `server.fs.allow: [".."]` in `web/vite.config.ts` and `"resolveJsonModule": true` in `web/tsconfig.json` so Vite and TypeScript bundle repo-root `seasons.json`.

## Visual & Copy Conventions

- **Design system ("Sharp Athletic")**:
  - **Fonts**: Strictly 2 fonts (`web/index.html`, `web/src/index.css`) — `Plus Jakarta Sans` for all UI, charts (`EChart`), headings, tables, and tabular numbers (`.tabular-nums`); `Barlow Condensed` (`.font-display`) strictly for oversized hero scores and major headline KPI numerals (`>= 28px`). Do not use `Inter`, `JetBrains Mono`, or uppercase monospace eyebrows.
  - **Surfaces & radii**: Subtle off-white light canvas (`#f8f8f9`) and true neutral obsidian dark mode (`#0a0a0c`) with hairline-divided workspace containers (`border-b border-[var(--border)] bg-[var(--surface)] lg:border-x`) and no nested rounded cards-in-cards. Sharp radii: `rounded-[3px]` for controls/buttons/inputs, `rounded-[4px]` for standalone cards/modals/dropdowns, `rounded-[2px]` for map frames, and `rounded-full` only for avatars and small indicator dots.
  - **Navigation**: Slim `48px` sticky top bar with an embedded `1.5px` group-distance-goal hairline (`AppShell.tsx`). Desktop renders inline tabs with inverted active state (`bg-[var(--text)] text-[var(--bg)]`); mobile (`< lg`) renders a fixed bottom tab bar (`Home`, `Overview`, `Map`, `H2H`, `Log`) with the Year in Review shortcut in the top bar.
  - **Profile pictures**: `<AthleteAvatar />` bundles images from `web/src/assets/avatars/<slug>.{webp,png,jpg,jpeg,avif}` (lowercase hyphenated athlete name) via Vite `import.meta.glob`, with zero 404s when absent and automatic fallback to bold initials on team color. Everyone sees the same configured photos.
  - **Copy**: Use plain, concrete wording directly from metrics. Keep UI text emoji-free and skip filler subtitles (e.g., omit `"Total logged"`, `"Vertical gain"`, `"12 athletes"`; include subtext only when informative like `"84.1% of 10k goal"`). Format elevation with a leading `+`.
- **Colors & numerals**: Reserve team colors (from `seasons.json` via `web/src/lib/seasons.ts`) strictly for team identity; use `ATHLETE_PALETTE` or neutral accents for non-team encodings and show team identity once per card or row. Apply `tabular-nums` to aligned metrics.

## Multi-Season Config (`seasons.json`)

Season dates, goals, team definitions (IDs, labels, colors, 4-step matrix/map ramps, rosters), multipliers, time-based rates, and pace/cap rules live in repo-root `seasons.json` and are loaded through `web/src/lib/seasons.ts`. The active season auto-selects from `getActiveSeasonYear(todayStr)` in `Pacific/Auckland` (falling back to `defaultYear`), `reviewYear` drives the `YYYY in Review` tab (`#replay`), and seasons with fewer than 2 teams render in pre-draft individual mode (`isTeamSeason()`). Adding a new season is a single JSON entry — no view or chart edits required.
