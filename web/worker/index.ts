import rawSeasons from "../../seasons.json";

interface D1Result<T = Record<string, unknown>> {
  results?: T[];
  success: boolean;
  meta?: Record<string, unknown>;
}

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}

interface Env {
  SHEET_CSV_URL?: string;
  DB?: D1Database;
  ROUTES_INGEST_TOKEN?: string;
  ASSETS: {
    fetch(request: Request | URL): Promise<Response>;
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

interface RouteRow {
  strava_id: string;
  athlete: string;
  team: string;
  sport: string;
  title: string;
  date_str: string;
  start_ts: number;
  distance_km: number;
  effort: number;
  bbox_json: string | null;
  poly: string;
  epsilon_m: number;
  updated_at: string;
}

interface IngestRouteInput {
  id?: unknown;
  name?: unknown;
  team?: unknown;
  type?: unknown;
  title?: unknown;
  dateStr?: unknown;
  startTs?: unknown;
  distanceKm?: unknown;
  effort?: unknown;
  rawPts?: unknown;
  pts?: unknown;
  bbox?: unknown;
  poly?: unknown;
  epsilonM?: unknown;
}

const DEFAULT_SHEET_CSV_URL =
  "https://docs.google.com/spreadsheets/d/e/2PACX-1vRePCvC9b_RY80n7ulOgVQQwKEWi5GZm8gDeyl7UTaTBONtAOqOsNgGGRm5R9vQtoospZ7RaPbIupBp/pub?gid=0&single=true&output=csv";

const EDGE_CACHE_KEY = "https://sleep-comp.internal/sheet-csv";
const EDGE_CACHE_TTL_SEC = 300;
const BROWSER_CACHE_TTL_SEC = 60;
const MAX_INGEST_BATCH = 250;

function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

function getEdgeCache(): Cache {
  const cacheStorage = caches as unknown as { default: Cache };
  return cacheStorage.default;
}

function routesCacheKey(scope: number | "all"): Request {
  return new Request(`https://sleep-comp.internal/routes-v1-${scope}`);
}

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

function parseBbox(raw: string | null): [number, number, number, number] | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.length === 4 &&
      parsed.every((v) => typeof v === "number" && Number.isFinite(v))
    ) {
      return [parsed[0], parsed[1], parsed[2], parsed[3]];
    }
  } catch {
    // Ignore malformed bbox_json
  }
  return undefined;
}

async function handleSheetRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const url = new URL(request.url);
  const forceRefresh = url.searchParams.get("refresh") === "1";
  const upstreamUrl = env.SHEET_CSV_URL || DEFAULT_SHEET_CSV_URL;

  const edgeCache = getEdgeCache();
  const cacheKey = new Request(EDGE_CACHE_KEY);

  if (!forceRefresh) {
    const hit = await edgeCache.match(cacheKey);
    if (hit) {
      const body = await hit.text();
      return new Response(body, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "X-Data-Source": "cache",
          "Cache-Control": `public, max-age=${BROWSER_CACHE_TTL_SEC}`,
        },
      });
    }
  }

  try {
    const upstream = await fetch(upstreamUrl, {
      headers: { "User-Agent": "SleepCompWeb/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (upstream.ok) {
      const text = await upstream.text();
      if (text.includes("Distance (km)") && text.length > 500) {
        const toCache = new Response(text, {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Cache-Control": `public, max-age=${EDGE_CACHE_TTL_SEC}`,
          },
        });
        ctx.waitUntil(edgeCache.put(cacheKey, toCache));

        return new Response(text, {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "X-Data-Source": "live",
            "Cache-Control": `public, max-age=${BROWSER_CACHE_TTL_SEC}`,
          },
        });
      }
    }
  } catch {
    // Fall back to bundled snapshot
  }

  try {
    const fallback = await env.ASSETS.fetch(new URL("/data-2026.csv", request.url));
    if (fallback.ok) {
      const text = await fallback.text();
      return new Response(text, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "X-Data-Source": "snapshot",
          "Cache-Control": `public, max-age=${BROWSER_CACHE_TTL_SEC}`,
        },
      });
    }
  } catch {
    // Fall through to 502
  }

  return new Response("Failed to load sheet CSV", { status: 502 });
}

async function handleRoutesGet(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonResponse({ error: "Method not allowed" }, 405, { Allow: "GET, HEAD" });
  }

  const url = new URL(request.url);
  const yearParam = (url.searchParams.get("year") ?? String(rawSeasons.defaultYear)).trim().toLowerCase();
  const isAll = yearParam === "all";
  if (!isAll && !/^\d{4}$/.test(yearParam)) {
    return jsonResponse({ error: "Invalid year" }, 400);
  }
  const year = isAll ? null : Number(yearParam);
  if (year !== null && (year < 2020 || year > 2100)) {
    return jsonResponse({ error: "Invalid year" }, 400);
  }

  if (!env.DB) {
    return jsonResponse({ error: "Routes database not configured" }, 404);
  }

  const forceRefresh = url.searchParams.get("refresh") === "1";
  const edgeCache = getEdgeCache();
  const cacheScope: number | "all" = isAll ? "all" : (year as number);
  const cacheKey = routesCacheKey(cacheScope);

  if (!forceRefresh) {
    const hit = await edgeCache.match(cacheKey);
    if (hit) {
      const body = await hit.text();
      return new Response(body, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Data-Source": "cache",
          "Cache-Control": `public, max-age=${BROWSER_CACHE_TTL_SEC}`,
        },
      });
    }
  }

  const result = isAll
    ? await env.DB.prepare(
        `SELECT strava_id, athlete, team, sport, title, date_str, start_ts,
                distance_km, effort, bbox_json, poly, epsilon_m, updated_at
         FROM routes
         WHERE deleted_at IS NULL
         ORDER BY date_str ASC, start_ts ASC, strava_id ASC`,
      ).all<RouteRow>()
    : await env.DB.prepare(
        `SELECT strava_id, athlete, team, sport, title, date_str, start_ts,
                distance_km, effort, bbox_json, poly, epsilon_m, updated_at
         FROM routes
         WHERE year = ? AND deleted_at IS NULL
         ORDER BY date_str ASC, start_ts ASC, strava_id ASC`,
      )
        .bind(year)
        .all<RouteRow>();

  const rows = result.results ?? [];
  if (rows.length === 0) {
    return jsonResponse({ error: "No routes found" }, 404);
  }

  let latestUpdatedAt = "";
  let epsilonM = 3.0;
  const activities = rows.map((row) => {
    if (row.updated_at && row.updated_at > latestUpdatedAt) {
      latestUpdatedAt = row.updated_at;
    }
    if (typeof row.epsilon_m === "number" && Number.isFinite(row.epsilon_m)) {
      epsilonM = row.epsilon_m;
    }
    const bbox = parseBbox(row.bbox_json);
    return {
      id: String(row.strava_id),
      name: String(row.athlete),
      team: String(row.team),
      type: String(row.sport),
      title: String(row.title ?? ""),
      dateStr: String(row.date_str),
      startTs: Number(row.start_ts) || 0,
      distanceKm: Number(row.distance_km) || 0,
      effort: Number(row.effort) || 0,
      ...(bbox ? { bbox } : {}),
      poly: String(row.poly),
    };
  });

  const payload = JSON.stringify({
    version: 1,
    year: cacheScope,
    epsilonM,
    generatedAt: latestUpdatedAt || new Date().toISOString(),
    count: activities.length,
    activities,
  });

  const toCache = new Response(payload, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": `public, max-age=${EDGE_CACHE_TTL_SEC}`,
    },
  });
  ctx.waitUntil(edgeCache.put(cacheKey, toCache));

  return new Response(payload, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Data-Source": "d1",
      "Cache-Control": `public, max-age=${BROWSER_CACHE_TTL_SEC}`,
    },
  });
}

async function handleRoutesIngest(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, { Allow: "POST" });
  }

  if (!env.DB || !env.ROUTES_INGEST_TOKEN) {
    return jsonResponse({ error: "Routes ingest not configured" }, 503);
  }

  const authHeader = request.headers.get("Authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  const token = match ? match[1].trim() : "";
  if (!token || !timingSafeEqual(token, env.ROUTES_INGEST_TOKEN)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  let body: { activities?: unknown };
  try {
    body = (await request.json()) as { activities?: unknown };
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  if (!Array.isArray(body?.activities)) {
    return jsonResponse({ error: "Expected activities array" }, 400);
  }
  if (body.activities.length > MAX_INGEST_BATCH) {
    return jsonResponse({ error: `Batch exceeds limit of ${MAX_INGEST_BATCH}` }, 400);
  }
  if (body.activities.length === 0) {
    return jsonResponse({ ok: true, upserted: 0, years: [] }, 200);
  }

  const upsertSql = `INSERT INTO routes (
    strava_id, year, athlete, team, sport, title, date_str, start_ts,
    distance_km, effort, raw_pts, pts, bbox_json, poly, epsilon_m, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  ON CONFLICT(strava_id) DO UPDATE SET
    year = excluded.year,
    athlete = excluded.athlete,
    team = excluded.team,
    sport = excluded.sport,
    title = excluded.title,
    date_str = excluded.date_str,
    start_ts = excluded.start_ts,
    distance_km = excluded.distance_km,
    effort = excluded.effort,
    raw_pts = excluded.raw_pts,
    pts = excluded.pts,
    bbox_json = excluded.bbox_json,
    poly = excluded.poly,
    epsilon_m = excluded.epsilon_m,
    updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`;

  const stmts: D1PreparedStatement[] = [];
  const affectedYears = new Set<number>();

  for (let i = 0; i < body.activities.length; i++) {
    const item = body.activities[i] as IngestRouteInput;
    if (!item || typeof item !== "object") {
      return jsonResponse({ error: `Invalid activity at index ${i}` }, 400);
    }

    const id = typeof item.id === "string" || typeof item.id === "number" ? String(item.id).trim() : "";
    const name = typeof item.name === "string" ? item.name.trim() : "";
    const dateStr = typeof item.dateStr === "string" ? item.dateStr.trim() : "";
    const poly = typeof item.poly === "string" ? item.poly.trim() : "";

    if (!id || !name || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !poly) {
      return jsonResponse(
        { error: `Activity at index ${i} missing valid id, name, dateStr, or poly` },
        400,
      );
    }

    const year = Number(dateStr.slice(0, 4));
    const team = typeof item.team === "string" && item.team.trim() ? item.team.trim() : "Other";
    const sport = typeof item.type === "string" && item.type.trim() ? item.type.trim() : "Workout";
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const startTs = typeof item.startTs === "number" && Number.isFinite(item.startTs) ? Math.trunc(item.startTs) : 0;
    const distanceKm = typeof item.distanceKm === "number" && Number.isFinite(item.distanceKm) ? item.distanceKm : 0;
    const effort = typeof item.effort === "number" && Number.isFinite(item.effort) ? item.effort : 0;
    const rawPts = typeof item.rawPts === "number" && Number.isFinite(item.rawPts) ? Math.trunc(item.rawPts) : 0;
    const pts = typeof item.pts === "number" && Number.isFinite(item.pts) ? Math.trunc(item.pts) : 0;
    const epsilonM =
      typeof item.epsilonM === "number" && Number.isFinite(item.epsilonM) && item.epsilonM > 0
        ? item.epsilonM
        : 3.0;
    const bboxJson =
      Array.isArray(item.bbox) &&
      item.bbox.length === 4 &&
      item.bbox.every((v) => typeof v === "number" && Number.isFinite(v))
        ? JSON.stringify(item.bbox)
        : null;

    affectedYears.add(year);
    stmts.push(
      env.DB.prepare(upsertSql).bind(
        id,
        year,
        name,
        team,
        sport,
        title,
        dateStr,
        startTs,
        distanceKm,
        effort,
        rawPts,
        pts,
        bboxJson,
        poly,
        epsilonM,
      ),
    );
  }

  await env.DB.batch(stmts);

  const edgeCache = getEdgeCache();
  await Promise.all([
    ...[...affectedYears].map((y) => edgeCache.delete(routesCacheKey(y))),
    edgeCache.delete(routesCacheKey("all")),
  ]);

  return jsonResponse(
    { ok: true, upserted: stmts.length, years: [...affectedYears].sort((a, b) => a - b) },
    200,
  );
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/sheet") {
      return handleSheetRequest(request, env, ctx);
    }
    if (url.pathname === "/api/routes") {
      return handleRoutesGet(request, env, ctx);
    }
    if (url.pathname === "/api/routes/ingest") {
      return handleRoutesIngest(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};
