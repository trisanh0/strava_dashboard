import { approxDistKm } from "./geo";
import type { Activity } from "./data";
import { decodePolyline } from "./polyline";
import type { TerritoryActivity } from "./territory";
import { LOCKED_RESOLUTION } from "./territory";

export type LoopSport = "Run" | "Ride" | "Hike" | "Walk";
export type LoopShape = "Loop" | "Out & back" | "One way";

export interface LoopRunEntry {
  route: TerritoryActivity;
  activity: Activity | null;
  timeMin: number;
  pace: number;
  elevationM: number;
}

export interface LoopAthleteStat {
  name: string;
  team: string;
  count: number;
  bestTimeMin: number;
  bestPace: number;
  bestDateStr: string;
  bestEntry: LoopRunEntry;
}

export interface RouteLoop {
  id: string;
  label: string;
  neighborhood: string;
  sport: LoopSport;
  shape: LoopShape;
  count: number;
  uniqueAthletes: number;
  avgDistanceKm: number;
  avgElevationM: number | null;
  center: [number, number]; // [lon, lat]
  bounds: [[number, number], [number, number]];
  representative: TerritoryActivity;
  runs: LoopRunEntry[];
  leaderboard: LoopAthleteStat[];
}

// Fine-grained neighborhood names (checked first) before wider metro labels
const NEIGHBORHOOD_LABELS: ReadonlyArray<{
  label: string;
  lat: number;
  lon: number;
  maxKm: number;
}> = [
  // Auckland suburbs & local landmarks
  { label: "Auckland CBD", lat: -36.846, lon: 174.764, maxKm: 1.7 },
  { label: "Parnell", lat: -36.854, lon: 174.787, maxKm: 1.6 },
  { label: "Grafton", lat: -36.861, lon: 174.773, maxKm: 1.3 },
  { label: "Newmarket", lat: -36.87, lon: 174.778, maxKm: 1.6 },
  { label: "Mission Bay", lat: -36.85, lon: 174.832, maxKm: 2.2 },
  { label: "Pt Chevalier", lat: -36.867, lon: 174.706, maxKm: 2.4 },
  { label: "Mt Eden", lat: -36.879, lon: 174.756, maxKm: 1.8 },
  { label: "Botany", lat: -36.931, lon: 174.918, maxKm: 3.0 },
  { label: "Flat Bush", lat: -36.961, lon: 174.911, maxKm: 2.8 },
  { label: "Manurewa", lat: -37.01, lon: 174.909, maxKm: 3.5 },
  { label: "Piha", lat: -36.955, lon: 174.47, maxKm: 4.5 },
  { label: "Clevedon", lat: -36.985, lon: 175.04, maxKm: 7.0 },
  { label: "Waitakere", lat: -36.92, lon: 174.56, maxKm: 10 },
  { label: "Auckland", lat: -36.85, lon: 174.76, maxKm: 35 },
  // Wider NZ & international
  { label: "Tongariro", lat: -39.13, lon: 175.61, maxKm: 35 },
  { label: "Tauranga", lat: -37.685, lon: 176.165, maxKm: 25 },
  { label: "Rotorua", lat: -38.14, lon: 176.25, maxKm: 25 },
  { label: "Hamilton", lat: -37.79, lon: 175.28, maxKm: 25 },
  { label: "Waitomo", lat: -38.26, lon: 175.11, maxKm: 25 },
  { label: "Wellington", lat: -41.29, lon: 174.78, maxKm: 30 },
  { label: "Christchurch", lat: -43.53, lon: 172.64, maxKm: 30 },
  { label: "Queenstown", lat: -45.03, lon: 168.66, maxKm: 30 },
  { label: "Dunedin", lat: -45.87, lon: 170.5, maxKm: 30 },
  { label: "Brisbane", lat: -27.47, lon: 153.02, maxKm: 35 },
  { label: "Sydney", lat: -33.87, lon: 151.21, maxKm: 35 },
  { label: "Melbourne", lat: -37.81, lon: 144.96, maxKm: 35 },
  { label: "London", lat: 51.51, lon: -0.13, maxKm: 35 },
  { label: "Paris", lat: 48.86, lon: 2.35, maxKm: 35 },
  { label: "Amsterdam", lat: 52.37, lon: 4.9, maxKm: 35 },
  { label: "Ljubljana", lat: 46.05, lon: 14.51, maxKm: 30 },
  { label: "Shangfancun", lat: 27.13, lon: 118.67, maxKm: 35 },
  { label: "Tokyo", lat: 35.68, lon: 139.77, maxKm: 35 },
  { label: "Seoul", lat: 37.57, lon: 126.98, maxKm: 35 },
];

function labelNeighborhood(lat: number, lon: number): string {
  let best: string | null = null;
  let bestDist = Infinity;
  for (const place of NEIGHBORHOOD_LABELS) {
    const d = approxDistKm(lat, lon, place.lat, place.lon);
    if (d <= place.maxKm && d < bestDist) {
      bestDist = d;
      best = place.label;
    }
  }
  if (best) return best;
  const ns = lat >= 0 ? "N" : "S";
  const ew = lon >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(2)}°${ns}, ${Math.abs(lon).toFixed(2)}°${ew}`;
}

function normalizeSport(raw: string): LoopSport {
  if (raw === "Ride" || raw === "EBikeRide" || raw === "GravelRide" || raw === "MountainBikeRide") {
    return "Ride";
  }
  if (raw === "Hike") return "Hike";
  if (raw === "Walk") return "Walk";
  return "Run";
}

function routeBounds(act: TerritoryActivity): [[number, number], [number, number]] {
  if (act.bbox && act.bbox.length === 4) {
    return [
      [act.bbox[0], act.bbox[1]],
      [act.bbox[2], act.bbox[3]],
    ];
  }
  const coords = act.coords ?? [];
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of coords) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return [
    [minLon, minLat],
    [maxLon, maxLat],
  ];
}

function detectRouteShape(act: TerritoryActivity): LoopShape {
  const coords =
    act.coords && act.coords.length >= 4
      ? act.coords
      : act.poly
        ? decodePolyline(act.poly)
        : [];
  if (coords.length < 4) return "Loop";

  const first = coords[0];
  const last = coords[coords.length - 1];
  const startEndKm = approxDistKm(first[1], first[0], last[1], last[0]);
  const distKm = Math.max(0.1, act.distanceKm);

  // Start and end well separated → one-way route
  if (startEndKm > 0.35 && startEndKm / distKm > 0.15) {
    return "One way";
  }

  // Distinguish out-and-back vs loop by checking how much of the return half retraces the outbound half
  const mid = Math.floor(coords.length / 2);
  const outStart = Math.floor(coords.length * 0.08);
  const outEnd = Math.max(outStart + 1, Math.floor(coords.length * 0.45));
  const retStart = Math.min(coords.length - 1, Math.floor(coords.length * 0.55));
  const retEnd = Math.max(retStart + 1, Math.floor(coords.length * 0.92));

  const outPts: Array<[number, number]> = [];
  const outStep = Math.max(1, Math.floor((outEnd - outStart) / 36));
  for (let i = outStart; i < outEnd; i += outStep) {
    outPts.push(coords[i]);
  }
  if (outPts.length === 0) outPts.push(coords[Math.max(0, mid - 1)]);

  const retStep = Math.max(1, Math.floor((retEnd - retStart) / 24));
  let checked = 0;
  let near = 0;
  for (let i = retStart; i < retEnd; i += retStep) {
    const [lon, lat] = coords[i];
    checked += 1;
    for (const [oLon, oLat] of outPts) {
      if (approxDistKm(lat, lon, oLat, oLon) <= 0.1) {
        near += 1;
        break;
      }
    }
  }

  if (checked > 0 && near / checked >= 0.45) {
    return "Out & back";
  }
  return "Loop";
}

function disambiguateLabels(loops: RouteLoop[]): void {
  const byLabel = new Map<string, RouteLoop[]>();
  for (const lp of loops) {
    const list = byLabel.get(lp.label);
    if (list) list.push(lp);
    else byLabel.set(lp.label, [lp]);
  }

  // Step 1: append shape when two routes share sport + distance and shapes differ
  for (const group of byLabel.values()) {
    if (group.length < 2) continue;
    const distinctShapes = new Set(group.map((g) => g.shape));
    if (distinctShapes.size > 1) {
      for (const lp of group) {
        lp.label = `${lp.label} · ${lp.shape}`;
      }
    }
  }

  // Step 2: append avg elevation when still colliding
  const byLabel2 = new Map<string, RouteLoop[]>();
  for (const lp of loops) {
    const list = byLabel2.get(lp.label);
    if (list) list.push(lp);
    else byLabel2.set(lp.label, [lp]);
  }
  for (const group of byLabel2.values()) {
    if (group.length < 2) continue;
    const distinctElev = new Set(group.map((g) => g.avgElevationM));
    if (distinctElev.size > 1) {
      for (const lp of group) {
        if (lp.avgElevationM !== null) {
          lp.label = `${lp.label} · +${lp.avgElevationM} m`;
        }
      }
    }
  }

  // Step 3: append neighborhood (or short index) for any remaining exact collisions
  const byLabel3 = new Map<string, RouteLoop[]>();
  for (const lp of loops) {
    const list = byLabel3.get(lp.label);
    if (list) list.push(lp);
    else byLabel3.set(lp.label, [lp]);
  }
  for (const group of byLabel3.values()) {
    if (group.length < 2) continue;
    const distinctHood = new Set(group.map((g) => g.neighborhood));
    if (distinctHood.size > 1) {
      for (const lp of group) {
        lp.label = `${lp.label} · ${lp.neighborhood}`;
      }
    } else {
      group.forEach((lp, idx) => {
        if (idx > 0) lp.label = `${lp.label} #${idx + 1}`;
      });
    }
  }
}

function buildSheetIndex(sheetActivities: Activity[]): Map<string, Activity[]> {
  const index = new Map<string, Activity[]>();
  for (const act of sheetActivities) {
    const key = `${act.name}|${act.dateStr}`;
    let list = index.get(key);
    if (!list) {
      list = [];
      index.set(key, list);
    }
    list.push(act);
  }
  return index;
}

function matchSheetActivity(route: TerritoryActivity, index: Map<string, Activity[]>): Activity | null {
  const bucket = index.get(`${route.name}|${route.dateStr}`);
  if (!bucket) return null;
  const tol = Math.max(0.35, route.distanceKm * 0.12);
  let best: Activity | null = null;
  let bestTypeMatch = false;
  let bestDelta = Infinity;
  for (const act of bucket) {
    const delta = Math.abs(act.distanceKm - route.distanceKm);
    if (delta > tol) continue;
    const typeMatch = act.type === route.type;
    if (
      !best ||
      (typeMatch && !bestTypeMatch) ||
      (typeMatch === bestTypeMatch && delta < bestDelta)
    ) {
      best = act;
      bestTypeMatch = typeMatch;
      bestDelta = delta;
    }
  }
  return best;
}

/**
 * Group recurring routes by H3 res-9 Jaccard similarity (zero backend).
 * Enriches matched runs with time, pace, and elevation from the Sheet dataset.
 */
export function computeRouteLoops(
  routes: TerritoryActivity[],
  sheetActivities: Activity[],
  minJaccard = 0.55,
): RouteLoop[] {
  const resKey = String(LOCKED_RESOLUTION);
  const sheetIndex = buildSheetIndex(sheetActivities);

  interface RawCluster {
    sport: LoopSport;
    repDist: number;
    repCells: Set<string>;
    items: TerritoryActivity[];
  }

  const clusters: RawCluster[] = [];

  for (const route of routes) {
    if (route.distanceKm < 1.5 || !route.poly) continue;
    const h3List = route.h3[resKey];
    if (!h3List || h3List.length < 3) continue;
    const cells = new Set(h3List);
    const sport = normalizeSport(route.type);

    let bestJ = 0;
    let bestCluster: RawCluster | null = null;
    for (const cl of clusters) {
      if (cl.sport !== sport) continue;
      if (Math.abs(route.distanceKm - cl.repDist) / Math.max(route.distanceKm, cl.repDist) > 0.25) {
        continue;
      }
      const rep = cl.repCells;
      const small = cells.size <= rep.size ? cells : rep;
      const large = cells.size <= rep.size ? rep : cells;
      let inter = 0;
      for (const c of small) {
        if (large.has(c)) inter += 1;
      }
      if (inter === 0) continue;
      const j = inter / (cells.size + rep.size - inter);
      if (j >= minJaccard && j > bestJ) {
        bestJ = j;
        bestCluster = cl;
      }
    }

    if (bestCluster) {
      bestCluster.items.push(route);
    } else {
      clusters.push({ sport, repDist: route.distanceKm, repCells: cells, items: [route] });
    }
  }

  const out: RouteLoop[] = [];
  for (let i = 0; i < clusters.length; i++) {
    const cl = clusters[i];
    if (cl.items.length < 5) continue;

    const avgDist =
      cl.items.reduce((sum, r) => sum + r.distanceKm, 0) / cl.items.length;

    // Pick representative route closest to average distance
    let rep = cl.items[0];
    let repDelta = Infinity;
    for (const r of cl.items) {
      const delta = Math.abs(r.distanceKm - avgDist);
      if (delta < repDelta) {
        repDelta = delta;
        rep = r;
      }
    }

    const bounds = routeBounds(rep);
    const center: [number, number] = [
      (bounds[0][0] + bounds[1][0]) / 2,
      (bounds[0][1] + bounds[1][1]) / 2,
    ];
    const neighborhood = labelNeighborhood(center[1], center[0]);

    const runs: LoopRunEntry[] = cl.items.map((route) => {
      const activity = matchSheetActivity(route, sheetIndex);
      return {
        route,
        activity,
        timeMin: activity?.timeMin ?? 0,
        pace: activity?.pace ?? 0,
        elevationM: activity?.elevationM ?? 0,
      };
    });

    runs.sort((a, b) => {
      // Fastest valid time first; fall back to most recent date
      const aHas = a.timeMin > 0;
      const bHas = b.timeMin > 0;
      if (aHas && bHas) return a.timeMin - b.timeMin;
      if (aHas !== bHas) return aHas ? -1 : 1;
      return b.route.dateStr.localeCompare(a.route.dateStr);
    });

    const elevValues = runs.filter((r) => r.elevationM > 0).map((r) => r.elevationM);
    const avgElevationM =
      elevValues.length > 0
        ? Math.round(elevValues.reduce((sum, v) => sum + v, 0) / elevValues.length)
        : null;

    const byAthlete = new Map<string, LoopAthleteStat>();
    for (const entry of runs) {
      const existing = byAthlete.get(entry.route.name);
      if (!existing) {
        byAthlete.set(entry.route.name, {
          name: entry.route.name,
          team: entry.route.team,
          count: 1,
          bestTimeMin: entry.timeMin,
          bestPace: entry.pace,
          bestDateStr: entry.route.dateStr,
          bestEntry: entry,
        });
      } else {
        existing.count += 1;
        const isFaster =
          entry.timeMin > 0 &&
          (existing.bestTimeMin <= 0 || entry.timeMin < existing.bestTimeMin);
        if (isFaster) {
          existing.bestTimeMin = entry.timeMin;
          existing.bestPace = entry.pace;
          existing.bestDateStr = entry.route.dateStr;
          existing.bestEntry = entry;
        }
      }
    }

    const leaderboard = [...byAthlete.values()].sort((a, b) => {
      const aHas = a.bestTimeMin > 0;
      const bHas = b.bestTimeMin > 0;
      if (aHas && bHas) return a.bestTimeMin - b.bestTimeMin;
      if (aHas !== bHas) return aHas ? -1 : 1;
      return b.count - a.count;
    });

    const shape = detectRouteShape(rep);

    out.push({
      id: `loop-${rep.id}`,
      label: `${cl.sport} · ${avgDist.toFixed(1)} km`,
      neighborhood,
      sport: cl.sport,
      shape,
      count: cl.items.length,
      uniqueAthletes: byAthlete.size,
      avgDistanceKm: avgDist,
      avgElevationM,
      center,
      bounds,
      representative: rep,
      runs,
      leaderboard,
    });
  }

  disambiguateLabels(out);

  out.sort(
    (a, b) =>
      b.uniqueAthletes - a.uniqueAthletes ||
      b.count - a.count ||
      a.label.localeCompare(b.label),
  );
  return out;
}
