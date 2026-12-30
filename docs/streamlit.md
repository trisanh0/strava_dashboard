Reference for editing, running, and verifying the legacy Streamlit app in `streamlit_dashboard/` (running in parallel with `web/` until retired).

## Local Run & Verification

- **Python environment**: Run Streamlit and verification scripts using the global `streamlit` binary and its own interpreter (`PY=$(head -n 1 $(which streamlit) | sed 's/^#!//')`), since `streamlit_dashboard/.venv` and default `python3` lack `streamlit`/`pandas`.
- **Working directory**: Run commands and Python scripts from `streamlit_dashboard/` so top-level imports (`config`, `utils`, `views`) resolve.
- **Dev server**: `cd streamlit_dashboard && streamlit run dashboard.py --server.port 8501 --server.headless true`.
- **Verification gate**: Before finishing any dashboard edit, run `cd streamlit_dashboard && $PY -c '...'` with `streamlit.testing.v1.AppTest.from_file("dashboard.py")` exercising modified tabs plus `Year in Review` (`Group Recap`, `My Year`, and 1-activity athlete `Jinchien`). Done means zero exceptions and zero deprecation warnings.
- **Dependencies**: Streamlit Community Cloud rebuilds packages whenever `streamlit_dashboard/requirements.txt` changes; keep only packages directly imported by `streamlit_dashboard/`.

## Streamlit 1.57 Rendering Constraints

- **Custom SVGs**: Build standalone XML (`<?xml ...?><svg xmlns="http://www.w3.org/2000/svg" ...>`) with explicit hex colors and render via `st.image(svg_str, width="stretch")`. `st.html()` strips inline `<svg>` tags via DOMPurify, and `<img>` SVGs ignore `currentColor`.
- **Inline JavaScript**: Use `st.html(..., unsafe_allow_javascript=True)` (un-iframed), wrapping scripts in an IIFE `(() => { ... })()` scoped to a unique per-render DOM ID so Streamlit reruns execute cleanly.
- **Iframes & PyDeck maps**: Use `st.iframe` (replacing deprecated `st.components.v1.html`). Deck.gl `_GlobeView`/`GlobeView` is unavailable in Streamlit's bundled `DeckGlJsonChart`; use tilted `pydeck` `MapView` instead. Keep `DISTANCE_LANDMARKS` in the Eastern Hemisphere (`lon > 0`) so great-circle arcs from Auckland stay unwrapped across the antimeridian.

## Data & Filter Boundaries

- **Sheet cache**: `load_data()` caches the published Google Sheet CSV for 30 minutes (`ttl=1800`).
- **Filter scopes**: `apply_filters()` returns `(filtered_df, history_df, athlete_scope_df)` for the 5 analytical tabs; `Year in Review` (tab 1) takes unfiltered `df` and owns its year selector.
- **Live sheet edge cases**: `WeightTraining`, `Elliptical`, and `StairStepper` log `0.0` `Effort` — filter `Effort > 0` in effort breakdowns. `Jinchien` has 1 activity — handle solo/singular cases in rivals, streaks, and summary formatting.

## Visual & Copy Conventions

- **Copy**: Use plain, concrete wording and self-explanatory labels directly from metrics — skip badges, flowery prose, and cryptic shorthand (such as `8–4 months` or `DNA`).
- **Colors**: Reserve `TEAM_COLORS` (`team_color_scale()`) strictly for team identity; use distinct palettes (`tableau20`, neutral accents) for non-team encodings and show team identity once per card or bar.
- **Layout & themes**: Support desktop and mobile (`<= 640px`) in dark and light Streamlit themes; pass `width="stretch"` on charts, buttons, and full-width images.

## 2027 Season Rollover

`COMPETITION_START_DATE`, `COMPETITION_END_DATE` (`streamlit_dashboard/config.py`), and the `"All Time"` sidebar default (`dashboard.py`) assume a single 2026 season. When teams are re-drafted for 2027, parameterize dates, goals, rosters, and the default sidebar window by season so 2026 and 2027 data remain separate.
