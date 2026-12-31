CREATE TABLE IF NOT EXISTS routes (
  strava_id   TEXT PRIMARY KEY,
  year        INTEGER NOT NULL,
  athlete     TEXT NOT NULL,
  team        TEXT NOT NULL,
  sport       TEXT NOT NULL,
  title       TEXT NOT NULL DEFAULT '',
  date_str    TEXT NOT NULL,
  start_ts    INTEGER NOT NULL DEFAULT 0,
  distance_km REAL NOT NULL DEFAULT 0,
  effort      REAL NOT NULL DEFAULT 0,
  raw_pts     INTEGER NOT NULL DEFAULT 0,
  pts         INTEGER NOT NULL DEFAULT 0,
  bbox_json   TEXT,
  poly        TEXT NOT NULL,
  epsilon_m   REAL NOT NULL DEFAULT 3.0,
  deleted_at  TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_routes_year_active
  ON routes (year, date_str)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_routes_athlete_date
  ON routes (athlete, date_str);
