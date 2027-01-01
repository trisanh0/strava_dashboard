import { cellArea, cellToBoundary, cellToLatLng, cellsToMultiPolygon, latLngToCell } from "h3-js";
import { decodePolyline } from "./polyline";
import type { SeasonConfig } from "./seasons";

export { decodePolyline };

export type TerritoryResolution = 8 | 9 | 10;
export type TerritoryMode = "turf_visits" | "turf_koth" | "heatmap" | "fog";
export type TerritoryOwner = string;

export const LOCKED_RESOLUTION: TerritoryResolution = 9;

export interface TerritoryActivity {
  id: string;
  name: string;
  team: string;
  type: string;
  title?: string;
  dateStr: string;
  startTs?: number;
  distanceKm: number;
  effort: number;
  poly?: string;
  bbox?: [number, number, number, number];
  /** Decoded GeoJSON coordinates [lon, lat] */
  coords?: [number, number][];
  h3: Record<string, string[]>;
}

export interface TerritoryDataset {
  sourceKind: "routes" | "sample";
  generatedAt: string;
  epsilonM?: number;
  fetchedActivities: number;
  gpsActivities: number;
  totalDistanceKm: number;
  skippedNoMap: number;
  skippedErrors: number;
  dateRange: { start: string; end: string };
  activities: TerritoryActivity[];
}

export interface TerritoryCluster {
  label: string;
  bounds: [[number, number], [number, number]];
  count: number;
}

export interface TerritoryExplorer {
  name: string;
  team: string;
  uniqueHexes: number;
  areaKm2: number;
  firstDiscoveries: number;
  activitiesCount: number;
  distanceKm: number;
  centroid: [number, number]; // [lon, lat]
  primaryBounds: [[number, number], [number, number]] | null;
}

export interface TerritoryEvent {
  id: string;
  name: string;
  team: string;
  type: string;
  title?: string;
  dateStr: string;
  distanceKm: number;
  effort: number;
  newHexes: number;
  flippedHexes: number;
  totalHexes: number;
  centroid: [number, number]; // [lon, lat]
}

export interface TerritoryTotals {
  hexesByTeam: Record<string, number>;
  km2ByTeam: Record<string, number>;
  contestedHexes: number;
  contestedKm2: number;
  totalHexes: number;
  totalKm2: number;
}

export interface TerritoryHexProperties {
  h3: string;
  owner: TerritoryOwner;
  totalVisits: number;
  visitsSummary: string;
  visitTier: 0 | 1 | 2 | 3;
  areaKm2: number;
  visitorsText: string;
  firstText: string;
  lastText: string;
  isFilteredOut: boolean;
}

export interface TerritoryRouteProperties {
  id: string;
  name: string;
  team: string;
  type: string;
  dateStr: string;
  title: string;
  distanceKm: number;
  isFilteredOut: boolean;
  isFocused: boolean;
}

export interface TerritoryFogRoute {
  name: string;
  team: string;
  bbox: [number, number, number, number];
  coords: [number, number][];
  merc: [number, number][];
}

function lngLatToMerc(lon: number, lat: number): [number, number] {
  const mx = lon / 360 + 0.5;
  const clampedLat = Math.max(-85.051129, Math.min(85.051129, lat));
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const my = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
  return [mx, my];
}

export interface TerritoryState {
  hexGeoJson: GeoJSON.FeatureCollection<GeoJSON.Polygon, TerritoryHexProperties>;
  routesGeoJson: GeoJSON.FeatureCollection<GeoJSON.LineString, TerritoryRouteProperties>;
  fogRoutes: TerritoryFogRoute[];
  fogMaskGeoJson: GeoJSON.FeatureCollection<GeoJSON.Polygon> | null;
  totals: TerritoryTotals;
  explorers: TerritoryExplorer[];
  recentEvents: TerritoryEvent[];
  clusters: TerritoryCluster[];
  primaryBounds: [[number, number], [number, number]] | null;
  allBounds: [[number, number], [number, number]] | null;
  maxVisits: number;
  routeCount: number;
  totalRouteDistanceKm: number;
  filteredActivityCount: number;
  dateRange: { start: string; end: string };
}

export interface MonthlyTerritoryRound {
  month: string; // "YYYY-01" .. "YYYY-12"
  shortLabel: string; // "Jan" .. "Dec"
  activitiesCount: number;
  hexesByTeam: Record<string, number>;
  contestedHexes: number;
  winner: string | "Tie" | null;
}

export interface MonthlyTerritorySummary {
  rounds: MonthlyTerritoryRound[];
  monthsWonByTeam: Record<string, number>;
  tiedMonths: number;
  latestActiveMonth: string | null;
}

const MONTH_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

const METERS_PER_DEG_LAT = 111320.0;

/**
 * Convert GeoJSON [lon, lat] polyline coordinates into deduplicated H3 cells.
 * Interpolates straight segments longer than 50 m so RDP-simplified routes do not skip hexes.
 */
export function polylineToH3Cells(
  coords: [number, number][],
  res: TerritoryResolution = LOCKED_RESOLUTION,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  const add = (lon: number, lat: number) => {
    const cell = latLngToCell(lat, lon, res);
    if (!seen.has(cell)) {
      seen.add(cell);
      out.push(cell);
    }
  };

  for (let i = 0; i < coords.length; i++) {
    const [lon1, lat1] = coords[i];
    add(lon1, lat1);

    if (i < coords.length - 1) {
      const [lon2, lat2] = coords[i + 1];
      const meanLatRad = (((lat1 + lat2) / 2) * Math.PI) / 180;
      const dy = (lat2 - lat1) * METERS_PER_DEG_LAT;
      const dx = (lon2 - lon1) * METERS_PER_DEG_LAT * Math.cos(meanLatRad);
      const distM = Math.hypot(dx, dy);

      // Interpolate normal segments; avoid bridging huge GPS pause teleports (>50 km)
      if (distM > 50 && distM <= 50000) {
        const steps = Math.ceil(distM / 50);
        for (let s = 1; s < steps; s++) {
          const t = s / steps;
          add(lon1 + (lon2 - lon1) * t, lat1 + (lat2 - lat1) * t);
        }
      }
    }
  }

  return out;
}

interface RawRoutesPayload {
  version?: number;
  year?: number | "all";
  epsilonM?: number;
  generatedAt?: string;
  count?: number;
  activities?: Array<{
    id: string;
    name: string;
    team: string;
    type: string;
    title?: string;
    dateStr: string;
    startTs?: number;
    distanceKm: number;
    effort: number;
    bbox?: [number, number, number, number];
    poly?: string;
  }>;
}

interface RawSamplePayload {
  generatedAt: string;
  fetchedActivities: number;
  gpsActivities: number;
  skippedNoMap: number;
  skippedErrors: number;
  dateRange: { start: string; end: string };
  activities: TerritoryActivity[];
}

async function fetchRoutesPayload(url: string): Promise<RawRoutesPayload | null> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    const ct = res.headers.get("content-type") ?? "";
    if (!res.ok || !ct.toLowerCase().includes("json")) return null;
    const raw = (await res.json()) as RawRoutesPayload;
    return Array.isArray(raw.activities) ? raw : null;
  } catch {
    return null;
  }
}

let territoryCacheEpoch = 0;
const territoryCache = new Map<string, Promise<TerritoryDataset | null>>();

export function loadTerritoryData(
  year: number | "all",
  refreshEpochOrForce: boolean | number = false,
  fallbackPath?: string,
): Promise<TerritoryDataset | null> {
  const cacheKey = `${year}|${fallbackPath ?? ""}`;
  let forceEdge = false;
  if (typeof refreshEpochOrForce === "number") {
    if (refreshEpochOrForce > territoryCacheEpoch) {
      territoryCache.clear();
      territoryCacheEpoch = refreshEpochOrForce;
    }
    forceEdge = territoryCacheEpoch > 0;
  } else if (refreshEpochOrForce === true) {
    territoryCache.delete(cacheKey);
    forceEdge = true;
  }

  const existing = territoryCache.get(cacheKey);
  if (existing) return existing;

  const promise = (async (): Promise<TerritoryDataset | null> => {
    try {
      // Prefer live /api/routes endpoint, falling back to local static routes JSON
      const apiUrl = `/api/routes?year=${year}${forceEdge ? "&refresh=1" : ""}`;
      const fallbackUrl =
        fallbackPath ?? (year === "all" ? "/routes-2026.json" : `/routes-${year}.json`);
      const raw =
        (await fetchRoutesPayload(apiUrl)) ??
        (await fetchRoutesPayload(fallbackUrl));
      if (raw) {
        const rawActs = raw.activities ?? [];
        const activities: TerritoryActivity[] = [];
        let minDate = "";
        let maxDate = "";
        let totalDistanceKm = 0;

        for (const a of rawActs) {
          if (!a.poly) continue;
          const coords = decodePolyline(a.poly);
          if (coords.length < 2) continue;
          const cells = polylineToH3Cells(coords, LOCKED_RESOLUTION);
          if (cells.length === 0) continue;

          if (!minDate || a.dateStr < minDate) minDate = a.dateStr;
          if (!maxDate || a.dateStr > maxDate) maxDate = a.dateStr;
          totalDistanceKm += Number(a.distanceKm) || 0;

          activities.push({
            id: String(a.id),
            name: a.name,
            team: a.team,
            type: a.type,
            title: a.title ?? "",
            dateStr: a.dateStr,
            startTs: a.startTs,
            distanceKm: Number(a.distanceKm) || 0,
            effort: Number(a.effort) || 0,
            poly: a.poly,
            bbox: a.bbox,
            coords,
            h3: { [String(LOCKED_RESOLUTION)]: cells },
          });
        }

        return {
          sourceKind: "routes",
          generatedAt: raw.generatedAt ?? new Date().toISOString(),
          epsilonM: raw.epsilonM,
          fetchedActivities: activities.length,
          gpsActivities: activities.length,
          totalDistanceKm: Number(totalDistanceKm.toFixed(1)),
          skippedNoMap: 0,
          skippedErrors: 0,
          dateRange: { start: minDate, end: maxDate },
          activities,
        };
      }

      if (year !== 2026) {
        return null;
      }

      // Fallback to legacy local H3 sample
      const sampleRes = await fetch("/territory-sample.json", { cache: "no-store" });
      if (sampleRes.status === 404) {
        return null;
      }
      if (!sampleRes.ok) {
        throw new Error(`Failed to load territory data (HTTP ${sampleRes.status}).`);
      }
      const sampleCt = sampleRes.headers.get("content-type") ?? "";
      if (!sampleCt.toLowerCase().includes("json")) {
        return null;
      }
      const sample = (await sampleRes.json()) as RawSamplePayload;
      const totalDistanceKm = sample.activities.reduce(
        (sum, a) => sum + (Number(a.distanceKm) || 0),
        0,
      );

      return {
        sourceKind: "sample",
        generatedAt: sample.generatedAt,
        fetchedActivities: sample.fetchedActivities,
        gpsActivities: sample.gpsActivities,
        totalDistanceKm: Number(totalDistanceKm.toFixed(1)),
        skippedNoMap: sample.skippedNoMap,
        skippedErrors: sample.skippedErrors,
        dateRange: sample.dateRange,
        activities: sample.activities,
      };
    } catch (err) {
      territoryCache.delete(cacheKey);
      throw err;
    }
  })();

  territoryCache.set(cacheKey, promise);
  return promise;
}

function signedRingArea(ring: [number, number][]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return sum / 2;
}

function ensureClosed(ring: [number, number][]): [number, number][] {
  if (ring.length === 0) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return ring;
  return [...ring, [first[0], first[1]]];
}

function ensureWinding(ring: [number, number][], ccw: boolean): [number, number][] {
  const closed = ensureClosed(ring);
  const area = signedRingArea(closed);
  if ((ccw && area < 0) || (!ccw && area > 0)) {
    return [...closed].reverse();
  }
  return closed;
}

function buildFogMask(cells: string[]): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  if (cells.length === 0) {
    return { type: "FeatureCollection", features: [] };
  }

  // Full-world cover polygon so Fit All never shows a bounding-box seam across the ocean
  const coverOuter = ensureWinding(
    [
      [-179.9, -84],
      [179.9, -84],
      [179.9, 84],
      [-179.9, 84],
      [-179.9, -84],
    ],
    true,
  );

  // cellsToMultiPolygon returns MultiPolygon coords in GeoJSON order when formatAsGeoJson=true
  const multi = cellsToMultiPolygon(cells, true);
  const holes: [number, number][][] = [];
  const islands: GeoJSON.Feature<GeoJSON.Polygon>[] = [];

  for (const poly of multi) {
    if (!poly || poly.length === 0) continue;
    const outerHole = poly[0].map(([lon, lat]) => [lon, lat] as [number, number]);
    if (outerHole.length >= 4) {
      holes.push(ensureWinding(outerHole, false));
    }
    // Any inner rings inside a cleared cluster represent unexplored "courtyard" islands to keep fogged
    for (let r = 1; r < poly.length; r++) {
      const island = poly[r].map(([lon, lat]) => [lon, lat] as [number, number]);
      if (island.length >= 4) {
        islands.push({
          type: "Feature",
          properties: {},
          geometry: {
            type: "Polygon",
            coordinates: [ensureWinding(island, true)],
          },
        });
      }
    }
  }

  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "Polygon",
          coordinates: [coverOuter, ...holes],
        },
      },
      ...islands,
    ],
  };
}

const KNOWN_CLUSTERS: Array<{
  label: string;
  lat: number;
  lon: number;
  radiusKm: number;
  trimPct: number;
}> = [
  { label: "Auckland", lat: -36.89, lon: 174.83, radiusKm: 22, trimPct: 0.04 },
  { label: "Botany", lat: -36.938, lon: 174.91, radiusKm: 5.5, trimPct: 0.03 },
  { label: "City", lat: -36.862, lon: 174.772, radiusKm: 5.5, trimPct: 0.03 },
  { label: "Brisbane", lat: -27.58, lon: 153.04, radiusKm: 20, trimPct: 0.04 },
  { label: "Tauranga", lat: -37.685, lon: 176.165, radiusKm: 12, trimPct: 0.04 },
  { label: "Dunedin", lat: -45.87, lon: 170.5, radiusKm: 14, trimPct: 0.04 },
  { label: "Sydney", lat: -33.8688, lon: 151.2093, radiusKm: 22, trimPct: 0.04 },
];

function resolveUniqueWinner(counts: Record<string, number>, teamIds: string[]): string | "Tie" {
  let bestTeam: string | null = null;
  let bestVal = -1;
  let tie = false;

  for (const tid of teamIds) {
    const val = counts[tid] ?? 0;
    if (val > bestVal) {
      bestVal = val;
      bestTeam = tid;
      tie = false;
    } else if (val === bestVal) {
      tie = true;
    }
  }

  if (tie || bestTeam === null || bestVal <= 0) return "Tie";
  return bestTeam;
}

export function computeMonthlyTerritoryRounds(
  dataset: TerritoryDataset,
  ownershipMode: "turf_visits" | "turf_koth",
  season: SeasonConfig,
  res: TerritoryResolution = LOCKED_RESOLUTION,
): MonthlyTerritorySummary {
  const resKey = String(res);
  const year = dataset.dateRange.start
    ? Number(dataset.dateRange.start.slice(0, 4)) || season.year
    : season.year;
  const teamIds = season.teams.map((t) => t.id);

  const buckets = new Map<string, TerritoryActivity[]>();
  for (const act of dataset.activities) {
    const ym = act.dateStr.slice(0, 7);
    let list = buckets.get(ym);
    if (!list) {
      list = [];
      buckets.set(ym, list);
    }
    list.push(act);
  }

  const rounds: MonthlyTerritoryRound[] = [];
  const monthsWonByTeam: Record<string, number> = {};
  for (const tid of teamIds) monthsWonByTeam[tid] = 0;
  let tiedMonths = 0;
  let latestActiveMonth: string | null = null;

  for (let m = 1; m <= 12; m++) {
    const ym = `${year}-${String(m).padStart(2, "0")}`;
    const shortLabel = MONTH_SHORT[m - 1];
    const list = buckets.get(ym) ?? [];
    const emptyHexes: Record<string, number> = {};
    for (const tid of teamIds) emptyHexes[tid] = 0;

    if (list.length === 0) {
      rounds.push({
        month: ym,
        shortLabel,
        activitiesCount: 0,
        hexesByTeam: emptyHexes,
        contestedHexes: 0,
        winner: null,
      });
      continue;
    }

    latestActiveMonth = ym;
    const sorted = [...list].sort(
      (a, b) =>
        (a.startTs ?? 0) - (b.startTs ?? 0) ||
        a.dateStr.localeCompare(b.dateStr) ||
        a.id.localeCompare(b.id),
    );

    const cells = new Map<string, { counts: Record<string, number>; lastTeam: string }>();
    for (const act of sorted) {
      const h3s = act.h3[resKey] ?? [];
      for (const h3 of h3s) {
        let c = cells.get(h3);
        if (!c) {
          c = { counts: {}, lastTeam: "" };
          cells.set(h3, c);
        }
        c.counts[act.team] = (c.counts[act.team] ?? 0) + 1;
        c.lastTeam = act.team;
      }
    }

    const hexesByTeam: Record<string, number> = { ...emptyHexes };
    let contestedHexes = 0;
    for (const c of cells.values()) {
      if (ownershipMode === "turf_visits") {
        const w = resolveUniqueWinner(c.counts, teamIds);
        if (w === "Tie") contestedHexes += 1;
        else hexesByTeam[w] = (hexesByTeam[w] ?? 0) + 1;
      } else if (c.lastTeam && teamIds.includes(c.lastTeam)) {
        hexesByTeam[c.lastTeam] = (hexesByTeam[c.lastTeam] ?? 0) + 1;
      }
    }

    const winner = resolveUniqueWinner(hexesByTeam, teamIds);
    if (winner === "Tie") tiedMonths += 1;
    else monthsWonByTeam[winner] = (monthsWonByTeam[winner] ?? 0) + 1;

    rounds.push({
      month: ym,
      shortLabel,
      activitiesCount: list.length,
      hexesByTeam,
      contestedHexes,
      winner,
    });
  }

  return {
    rounds,
    monthsWonByTeam,
    tiedMonths,
    latestActiveMonth,
  };
}

function approxDistKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const meanLatRad = (((lat1 + lat2) / 2) * Math.PI) / 180;
  const dy = (lat2 - lat1) * 111.32;
  const dx = (lon2 - lon1) * 111.32 * Math.cos(meanLatRad);
  return Math.hypot(dx, dy);
}

function computeCoordsBbox(coords: [number, number][]): [number, number, number, number] {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of coords) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return [minLon, minLat, maxLon, maxLat];
}

function densestCentroid(pts: Array<[number, number]>): [number, number] {
  if (pts.length === 0) return [174.7633, -36.8485];
  const buckets = new Map<string, Array<[number, number]>>();
  for (const pt of pts) {
    const key = `${Math.floor(pt[1] / 2)}_${Math.floor(pt[0] / 2)}`;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(pt);
  }
  let best: Array<[number, number]> = pts;
  for (const list of buckets.values()) {
    if (best === pts || list.length > best.length) {
      best = list;
    }
  }
  let lonSum = 0;
  let latSum = 0;
  for (const [lon, lat] of best) {
    lonSum += lon;
    latSum += lat;
  }
  return [lonSum / best.length, latSum / best.length];
}

function densestBounds(
  pts: Array<[number, number]>,
): [[number, number], [number, number]] | null {
  if (pts.length === 0) return null;
  const buckets = new Map<string, Array<[number, number]>>();
  for (const pt of pts) {
    const key = `${Math.floor(pt[1] / 2)}_${Math.floor(pt[0] / 2)}`;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(pt);
  }
  let best: Array<[number, number]> = pts;
  for (const list of buckets.values()) {
    if (best === pts || list.length > best.length) {
      best = list;
    }
  }
  const lons = best.map((p) => p[0]).sort((a, b) => a - b);
  const lats = best.map((p) => p[1]).sort((a, b) => a - b);
  const n = best.length;
  const lo = n >= 20 ? Math.floor(n * 0.03) : 0;
  const hi = n >= 20 ? Math.max(lo, n - 1 - lo) : n - 1;
  let minLon = lons[lo];
  let maxLon = lons[hi];
  let minLat = lats[lo];
  let maxLat = lats[hi];
  const MIN_SPAN = 0.008;
  if (maxLon - minLon < MIN_SPAN) {
    const mid = (minLon + maxLon) / 2;
    minLon = mid - MIN_SPAN / 2;
    maxLon = mid + MIN_SPAN / 2;
  }
  if (maxLat - minLat < MIN_SPAN) {
    const mid = (minLat + maxLat) / 2;
    minLat = mid - MIN_SPAN / 2;
    maxLat = mid + MIN_SPAN / 2;
  }
  return [
    [minLon, minLat],
    [maxLon, maxLat],
  ];
}

interface CellAccumulator {
  h3: string;
  areaKm2: number;
  lat: number;
  lon: number;
  visitsByTeam: Record<string, number>;
  effortByTeam: Record<string, number>;
  totalVisits: number;
  firstVisit: { name: string; team: string; dateStr: string; type: string };
  lastVisit: { name: string; team: string; dateStr: string; type: string };
  visitorCounts: Map<string, { name: string; team: string; count: number }>;
  athleteSet: Set<string>;
  teamSet: Set<string>;
}

export function computeTerritoryState(
  dataset: TerritoryDataset,
  mode: TerritoryMode,
  filterAthlete: string | null,
  season: SeasonConfig,
  res: TerritoryResolution = LOCKED_RESOLUTION,
  filterTeam: string | null = null,
  monthFilter: string | null = null,
): TerritoryState {
  const resKey = String(res);
  const teamIds = season.teams.map((t) => t.id);
  const hasFilter = filterAthlete !== null || filterTeam !== null;
  const matchesFilter = (name: string, team: string) =>
    (filterAthlete === null || name === filterAthlete) &&
    (filterTeam === null || team === filterTeam);
  const sourceActivities = monthFilter
    ? dataset.activities.filter((a) => a.dateStr.startsWith(monthFilter))
    : dataset.activities;
  const chronological = [...sourceActivities].sort(
    (a, b) =>
      (a.startTs ?? 0) - (b.startTs ?? 0) ||
      a.dateStr.localeCompare(b.dateStr) ||
      a.id.localeCompare(b.id),
  );
  let rangeStart = "";
  let rangeEnd = "";
  for (const act of chronological) {
    if (!rangeStart || act.dateStr < rangeStart) rangeStart = act.dateStr;
    if (!rangeEnd || act.dateStr > rangeEnd) rangeEnd = act.dateStr;
  }

  const cellMap = new Map<string, CellAccumulator>();
  const explorerAgg = new Map<
    string,
    {
      name: string;
      team: string;
      hexSet: Set<string>;
      areaKm2: number;
      firstDiscoveries: number;
      activitiesCount: number;
      distanceKm: number;
      points: Array<[number, number]>;
    }
  >();

  const eventsAsc: TerritoryEvent[] = [];
  const routeFeatures: GeoJSON.Feature<GeoJSON.LineString, TerritoryRouteProperties>[] = [];
  const fogRoutes: TerritoryFogRoute[] = [];
  let totalRouteDistanceKm = 0;

  for (const act of chronological) {
    if (act.coords && act.coords.length >= 2) {
      const inFilter = matchesFilter(act.name, act.team);
      if (!hasFilter || inFilter) {
        totalRouteDistanceKm += act.distanceKm;
      }
      fogRoutes.push({
        name: act.name,
        team: act.team,
        bbox: act.bbox ?? computeCoordsBbox(act.coords),
        coords: act.coords,
        merc: act.coords.map(([lon, lat]) => lngLatToMerc(lon, lat)),
      });
      if (!hasFilter || inFilter) {
        routeFeatures.push({
          type: "Feature",
          properties: {
            id: act.id,
            name: act.name,
            team: act.team,
            type: act.type,
            dateStr: act.dateStr,
            title: act.title ?? "",
            distanceKm: act.distanceKm,
            isFilteredOut: false,
            isFocused: hasFilter && inFilter,
          },
          geometry: {
            type: "LineString",
            coordinates: act.coords,
          },
        });
      }
    }

    const cells = act.h3[resKey] ?? [];
    if (cells.length === 0) continue;

    let exp = explorerAgg.get(act.name);
    if (!exp) {
      exp = {
        name: act.name,
        team: act.team,
        hexSet: new Set(),
        areaKm2: 0,
        firstDiscoveries: 0,
        activitiesCount: 0,
        distanceKm: 0,
        points: [],
      };
      explorerAgg.set(act.name, exp);
    }
    exp.activitiesCount += 1;
    exp.distanceKm += act.distanceKm;

    let newHexes = 0;
    let flippedHexes = 0;
    let actLatSum = 0;
    let actLonSum = 0;

    for (const h3 of cells) {
      let acc = cellMap.get(h3);
      if (!acc) {
        const [lat, lon] = cellToLatLng(h3);
        acc = {
          h3,
          areaKm2: cellArea(h3, "km2"),
          lat,
          lon,
          visitsByTeam: {},
          effortByTeam: {},
          totalVisits: 0,
          firstVisit: { name: act.name, team: act.team, dateStr: act.dateStr, type: act.type },
          lastVisit: { name: act.name, team: act.team, dateStr: act.dateStr, type: act.type },
          visitorCounts: new Map(),
          athleteSet: new Set(),
          teamSet: new Set(),
        };
        cellMap.set(h3, acc);
        newHexes += 1;
        exp.firstDiscoveries += 1;
      } else if (acc.lastVisit.team !== act.team) {
        flippedHexes += 1;
      }

      acc.visitsByTeam[act.team] = (acc.visitsByTeam[act.team] ?? 0) + 1;
      acc.effortByTeam[act.team] = (acc.effortByTeam[act.team] ?? 0) + act.effort;
      acc.totalVisits += 1;
      acc.lastVisit = { name: act.name, team: act.team, dateStr: act.dateStr, type: act.type };
      acc.athleteSet.add(act.name);
      acc.teamSet.add(act.team);

      const vc = acc.visitorCounts.get(act.name);
      if (vc) vc.count += 1;
      else acc.visitorCounts.set(act.name, { name: act.name, team: act.team, count: 1 });

      if (!exp.hexSet.has(h3)) {
        exp.hexSet.add(h3);
        exp.areaKm2 += acc.areaKm2;
      }
      exp.points.push([acc.lon, acc.lat]);

      actLatSum += acc.lat;
      actLonSum += acc.lon;
    }

    eventsAsc.push({
      id: act.id,
      name: act.name,
      team: act.team,
      type: act.type,
      title: act.title,
      dateStr: act.dateStr,
      distanceKm: act.distanceKm,
      effort: act.effort,
      newHexes,
      flippedHexes,
      totalHexes: cells.length,
      centroid: [actLonSum / cells.length, actLatSum / cells.length],
    });
  }

  const hexesByTeam: Record<string, number> = {};
  const km2ByTeam: Record<string, number> = {};
  for (const tid of teamIds) {
    hexesByTeam[tid] = 0;
    km2ByTeam[tid] = 0;
  }
  let contestedHexes = 0;
  let contestedKm2 = 0;
  let totalKm2 = 0;
  let maxVisits = 1;

  const lats: number[] = [];
  const lons: number[] = [];
  const features: GeoJSON.Feature<GeoJSON.Polygon, TerritoryHexProperties>[] = [];
  const allCellIds: string[] = [];

  for (const acc of cellMap.values()) {
    allCellIds.push(acc.h3);
    lats.push(acc.lat);
    lons.push(acc.lon);
    if (acc.totalVisits > maxVisits) maxVisits = acc.totalVisits;
    totalKm2 += acc.areaKm2;

    let owner: TerritoryOwner = "Cleared";
    if (mode === "turf_visits") {
      const winner = resolveUniqueWinner(acc.visitsByTeam, teamIds);
      owner = winner === "Tie" ? "Contested" : winner;
    } else if (mode === "turf_koth") {
      owner = acc.lastVisit.team && teamIds.includes(acc.lastVisit.team) ? acc.lastVisit.team : "Contested";
    } else {
      owner = "Cleared";
    }

    if (owner === "Contested") {
      contestedHexes += 1;
      contestedKm2 += acc.areaKm2;
    } else if (owner !== "Cleared") {
      hexesByTeam[owner] = (hexesByTeam[owner] ?? 0) + 1;
      km2ByTeam[owner] = (km2ByTeam[owner] ?? 0) + acc.areaKm2;
    }

    const visitorsSorted = Array.from(acc.visitorCounts.values()).sort((a, b) => b.count - a.count);
    const visitorsText = visitorsSorted
      .slice(0, 4)
      .map((v) => `${v.name} (${v.count})`)
      .join(", ");
    const visitTier: 0 | 1 | 2 | 3 =
      acc.totalVisits >= 5 ? 3 : acc.totalVisits >= 3 ? 2 : acc.totalVisits >= 2 ? 1 : 0;

    const ring = cellToBoundary(acc.h3, true).map(([lon, lat]) => [lon, lat] as [number, number]);
    const isFilteredOut =
      (filterAthlete !== null && !acc.athleteSet.has(filterAthlete)) ||
      (filterTeam !== null && !acc.teamSet.has(filterTeam));

    const visitsSummary = `${season.teams
      .map((t) => `${t.shortLabel} ${acc.visitsByTeam[t.id] ?? 0}`)
      .join(" · ")} (${acc.totalVisits} total)`;

    features.push({
      type: "Feature",
      properties: {
        h3: acc.h3,
        owner,
        totalVisits: acc.totalVisits,
        visitsSummary,
        visitTier,
        areaKm2: Number(acc.areaKm2.toFixed(3)),
        visitorsText: visitorsSorted.length > 4 ? `${visitorsText} +${visitorsSorted.length - 4}` : visitorsText,
        firstText: `${acc.firstVisit.name} · ${acc.firstVisit.dateStr}`,
        lastText: `${acc.lastVisit.name} · ${acc.lastVisit.dateStr}`,
        isFilteredOut,
      },
      geometry: {
        type: "Polygon",
        coordinates: [ensureWinding(ring, true)],
      },
    });
  }

  let allBounds: [[number, number], [number, number]] | null = null;
  let primaryBounds: [[number, number], [number, number]] | null = null;
  const clusters: TerritoryCluster[] = [];

  if (lats.length > 0) {
    allBounds = [
      [Math.min(...lons), Math.min(...lats)],
      [Math.max(...lons), Math.max(...lats)],
    ];

    for (const def of KNOWN_CLUSTERS) {
      const cLats: number[] = [];
      const cLons: number[] = [];
      for (let i = 0; i < lats.length; i++) {
        if (approxDistKm(lats[i], lons[i], def.lat, def.lon) <= def.radiusKm) {
          cLats.push(lats[i]);
          cLons.push(lons[i]);
        }
      }
      if (cLats.length >= 3) {
        cLats.sort((a, b) => a - b);
        cLons.sort((a, b) => a - b);
        const n = cLats.length;
        const lo = n >= 12 ? Math.floor(n * def.trimPct) : 0;
        const hi = n >= 12 ? Math.max(lo, n - 1 - lo) : n - 1;
        clusters.push({
          label: def.label,
          bounds: [
            [cLons[lo], cLats[lo]],
            [cLons[hi], cLats[hi]],
          ],
          count: n,
        });
      }
    }

    if (clusters.length > 0) {
      primaryBounds = clusters[0].bounds;
    } else {
      const buckets = new Map<string, { lats: number[]; lons: number[] }>();
      for (let i = 0; i < lats.length; i++) {
        const key = `${Math.floor(lats[i] / 2)}_${Math.floor(lons[i] / 2)}`;
        let b = buckets.get(key);
        if (!b) {
          b = { lats: [], lons: [] };
          buckets.set(key, b);
        }
        b.lats.push(lats[i]);
        b.lons.push(lons[i]);
      }
      let best: { lats: number[]; lons: number[] } | null = null;
      for (const b of buckets.values()) {
        if (!best || b.lats.length > best.lats.length) best = b;
      }
      primaryBounds =
        best && best.lats.length > 0
          ? [
              [Math.min(...best.lons), Math.min(...best.lats)],
              [Math.max(...best.lons), Math.max(...best.lats)],
            ]
          : allBounds;
    }
  }

  const fogMaskGeoJson =
    mode === "fog" && allBounds && routeFeatures.length === 0 ? buildFogMask(allCellIds) : null;

  const explorers: TerritoryExplorer[] = Array.from(explorerAgg.values())
    .map((e) => ({
      name: e.name,
      team: e.team,
      uniqueHexes: e.hexSet.size,
      areaKm2: Number(e.areaKm2.toFixed(2)),
      firstDiscoveries: e.firstDiscoveries,
      activitiesCount: e.activitiesCount,
      distanceKm: Number(e.distanceKm.toFixed(1)),
      centroid: densestCentroid(e.points),
      primaryBounds: densestBounds(e.points),
    }))
    .sort((a, b) =>
      mode === "heatmap"
        ? b.activitiesCount - a.activitiesCount || b.distanceKm - a.distanceKm
        : b.uniqueHexes - a.uniqueHexes || b.firstDiscoveries - a.firstDiscoveries,
    );

  const recentDesc = [...eventsAsc].reverse();
  const recentEvents = hasFilter
    ? recentDesc.filter((ev) => matchesFilter(ev.name, ev.team)).slice(0, 20)
    : recentDesc.slice(0, 20);

  return {
    hexGeoJson: { type: "FeatureCollection", features },
    routesGeoJson: { type: "FeatureCollection", features: routeFeatures },
    fogRoutes,
    fogMaskGeoJson,
    totals: {
      hexesByTeam,
      km2ByTeam: Object.fromEntries(
        Object.entries(km2ByTeam).map(([k, v]) => [k, Number(v.toFixed(2))]),
      ),
      contestedHexes,
      contestedKm2: Number(contestedKm2.toFixed(2)),
      totalHexes: cellMap.size,
      totalKm2: Number(totalKm2.toFixed(2)),
    },
    explorers,
    recentEvents,
    clusters,
    primaryBounds,
    allBounds,
    maxVisits,
    routeCount: routeFeatures.length,
    totalRouteDistanceKm: Number(totalRouteDistanceKm.toFixed(1)),
    filteredActivityCount: chronological.length,
    dateRange: { start: rangeStart, end: rangeEnd },
  };
}
