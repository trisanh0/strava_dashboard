import type { Activity } from "./data";

export interface LightRouteActivity {
  id: string;
  name: string;
  team: string;
  type: string;
  title: string;
  dateStr: string;
  startTs: number;
  distanceKm: number;
  effort: number;
  bbox?: [number, number, number, number];
  poly: string;
}

interface RawRoutesPayload {
  activities?: Array<{
    id?: string | number;
    name?: string;
    team?: string;
    type?: string;
    title?: string;
    dateStr?: string;
    startTs?: number;
    distanceKm?: number;
    effort?: number;
    bbox?: [number, number, number, number];
    poly?: string;
  }>;
}

/**
 * Decode a Google Encoded Polyline (precision 1e5, encoded as lat/lon)
 * into GeoJSON [lon, lat] coordinate pairs.
 */
export function decodePolyline(encoded: string): [number, number][] {
  const coords: [number, number][] = [];
  let idx = 0;
  const len = encoded.length;
  let lat = 0;
  let lon = 0;

  while (idx < len) {
    let result = 0;
    let shift = 0;
    let b = 0;
    do {
      if (idx >= len) return coords;
      b = encoded.charCodeAt(idx++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    result = 0;
    shift = 0;
    do {
      if (idx >= len) return coords;
      b = encoded.charCodeAt(idx++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lon += result & 1 ? ~(result >> 1) : result >> 1;

    coords.push([lon / 1e5, lat / 1e5]);
  }

  return coords;
}

let cacheEpoch = 0;
const cachedByYear = new Map<number | "all", Promise<LightRouteActivity[] | null>>();

export function invalidateLightRoutesCache(year?: number | "all"): void {
  cacheEpoch += 1;
  if (year === undefined) {
    cachedByYear.clear();
  } else {
    cachedByYear.delete(year);
  }
}

async function fetchRoutesJson(url: string): Promise<RawRoutesPayload | null> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.toLowerCase().includes("json")) return null;
    const payload = (await res.json()) as RawRoutesPayload;
    return Array.isArray(payload.activities) ? payload : null;
  } catch {
    return null;
  }
}

/**
 * Load lightweight polyline route previews without pulling h3-js or maplibre-gl.
 * Prefers /api/routes?year={year}, falling back to fallbackPath ?? /routes-{year}.json
 * (or /routes-2026.json when year === "all"). Silently resolves to null when neither is available.
 */
export function loadLightRoutes(
  year: number | "all",
  forceRefresh = false,
  fallbackPath?: string,
): Promise<LightRouteActivity[] | null> {
  if (forceRefresh) {
    cachedByYear.delete(year);
  }
  const existing = cachedByYear.get(year);
  if (existing) return existing;

  const bypassEdge = forceRefresh || cacheEpoch > 0;
  const promise = (async () => {
    try {
      const apiUrl = `/api/routes?year=${year}${bypassEdge ? "&refresh=1" : ""}`;
      const fallbackUrl =
        fallbackPath ?? (year === "all" ? "/routes-2026.json" : `/routes-${year}.json`);
      const payload =
        (await fetchRoutesJson(apiUrl)) ??
        (await fetchRoutesJson(fallbackUrl));
      if (!payload?.activities) return null;

      const out: LightRouteActivity[] = [];
      for (const a of payload.activities) {
        if (!a || !a.poly || !a.name || !a.dateStr) continue;
        out.push({
          id: String(a.id ?? ""),
          name: String(a.name),
          team: String(a.team ?? ""),
          type: String(a.type ?? "Workout"),
          title: String(a.title ?? ""),
          dateStr: String(a.dateStr),
          startTs: Number(a.startTs) || 0,
          distanceKm: Number(a.distanceKm) || 0,
          effort: Number(a.effort) || 0,
          bbox: a.bbox,
          poly: a.poly,
        });
      }
      return out;
    } catch {
      cachedByYear.delete(year);
      return null;
    }
  })();

  cachedByYear.set(year, promise);
  return promise;
}

/**
 * Match a Sheet activity to its corresponding GPS polyline route.
 */
export function matchActivityToRoute(
  act: Activity,
  routes: LightRouteActivity[],
): LightRouteActivity | null {
  if (routes.length === 0) return null;
  const tol = Math.max(0.35, act.distanceKm * 0.12);

  let best: LightRouteActivity | null = null;
  let bestTypeMatch = false;
  let bestDelta = Infinity;

  for (const r of routes) {
    if (r.name !== act.name || r.dateStr !== act.dateStr) continue;
    const delta = Math.abs(r.distanceKm - act.distanceKm);
    if (delta > tol) continue;
    const typeMatch = r.type === act.type;

    if (
      !best ||
      (typeMatch && !bestTypeMatch) ||
      (typeMatch === bestTypeMatch && delta < bestDelta)
    ) {
      best = r;
      bestTypeMatch = typeMatch;
      bestDelta = delta;
    }
  }

  return best;
}

export type RouteIndex = Map<string, LightRouteActivity[]>;

/**
 * Bucket routes by athlete and date for fast matching across large activity lists.
 */
export function buildRouteIndex(routes: LightRouteActivity[] | null): RouteIndex {
  const map: RouteIndex = new Map();
  if (!routes) return map;
  for (const rt of routes) {
    const key = `${rt.name}|${rt.dateStr}`;
    let list = map.get(key);
    if (!list) {
      list = [];
      map.set(key, list);
    }
    list.push(rt);
  }
  return map;
}

export function matchActivityFromIndex(
  act: Activity,
  index: RouteIndex,
): LightRouteActivity | null {
  const bucket = index.get(`${act.name}|${act.dateStr}`);
  if (!bucket) return null;
  return matchActivityToRoute(act, bucket);
}
