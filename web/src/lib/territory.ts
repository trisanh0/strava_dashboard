import { cellArea, cellToBoundary, cellToLatLng, cellsToMultiPolygon } from "h3-js";

export type TerritoryResolution = 8 | 9 | 10;
export type TerritoryMode = "turf_visits" | "turf_koth" | "fog";
export type TerritoryOwner = "Srikar" | "Ravi" | "Contested" | "Cleared";

export interface TerritoryActivity {
  id: string;
  name: string;
  team: string;
  type: string;
  dateStr: string;
  distanceKm: number;
  effort: number;
  h3: Record<string, string[]>;
}

export interface TerritoryDataset {
  generatedAt: string;
  fetchedActivities: number;
  gpsActivities: number;
  skippedNoMap: number;
  skippedErrors: number;
  dateRange: { start: string; end: string };
  activities: TerritoryActivity[];
}

export interface TerritoryExplorer {
  name: string;
  team: string;
  uniqueHexes: number;
  areaKm2: number;
  firstDiscoveries: number;
  activitiesCount: number;
  centroid: [number, number]; // [lon, lat]
}

export interface TerritoryEvent {
  id: string;
  name: string;
  team: string;
  type: string;
  dateStr: string;
  distanceKm: number;
  effort: number;
  newHexes: number;
  flippedHexes: number;
  totalHexes: number;
  centroid: [number, number]; // [lon, lat]
}

export interface TerritoryTotals {
  srikarHexes: number;
  srikarKm2: number;
  raviHexes: number;
  raviKm2: number;
  contestedHexes: number;
  contestedKm2: number;
  totalHexes: number;
  totalKm2: number;
}

export interface TerritoryHexProperties {
  h3: string;
  owner: TerritoryOwner;
  totalVisits: number;
  srikarVisits: number;
  raviVisits: number;
  visitTier: 0 | 1 | 2 | 3;
  areaKm2: number;
  visitorsText: string;
  firstText: string;
  lastText: string;
  isFilteredOut: boolean;
}

export interface TerritoryState {
  hexGeoJson: GeoJSON.FeatureCollection<GeoJSON.Polygon, TerritoryHexProperties>;
  fogMaskGeoJson: GeoJSON.FeatureCollection<GeoJSON.Polygon> | null;
  totals: TerritoryTotals;
  explorers: TerritoryExplorer[];
  recentEvents: TerritoryEvent[];
  primaryBounds: [[number, number], [number, number]] | null;
  allBounds: [[number, number], [number, number]] | null;
  maxVisits: number;
}

export async function loadTerritorySample(): Promise<TerritoryDataset | null> {
  const res = await fetch("/territory-sample.json", { cache: "no-store" });
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`Failed to load territory data (HTTP ${res.status}).`);
  }
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("json")) {
    return null;
  }
  return (await res.json()) as TerritoryDataset;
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

function buildFogMask(
  cells: string[],
  _allBounds: [[number, number], [number, number]],
): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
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

interface CellAccumulator {
  h3: string;
  areaKm2: number;
  lat: number;
  lon: number;
  srikarVisits: number;
  raviVisits: number;
  srikarEffort: number;
  raviEffort: number;
  totalVisits: number;
  firstVisit: { name: string; team: string; dateStr: string; type: string };
  lastVisit: { name: string; team: string; dateStr: string; type: string };
  visitorCounts: Map<string, { name: string; team: string; count: number }>;
  athleteSet: Set<string>;
}

export function computeTerritoryState(
  dataset: TerritoryDataset,
  res: TerritoryResolution,
  mode: TerritoryMode,
  filterAthlete: string | null,
): TerritoryState {
  const resKey = String(res);
  const chronological = [...dataset.activities].sort(
    (a, b) => a.dateStr.localeCompare(b.dateStr) || a.id.localeCompare(b.id),
  );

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
      latSum: number;
      lonSum: number;
      ptCount: number;
    }
  >();

  const eventsAsc: TerritoryEvent[] = [];

  for (const act of chronological) {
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
        latSum: 0,
        lonSum: 0,
        ptCount: 0,
      };
      explorerAgg.set(act.name, exp);
    }
    exp.activitiesCount += 1;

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
          srikarVisits: 0,
          raviVisits: 0,
          srikarEffort: 0,
          raviEffort: 0,
          totalVisits: 0,
          firstVisit: { name: act.name, team: act.team, dateStr: act.dateStr, type: act.type },
          lastVisit: { name: act.name, team: act.team, dateStr: act.dateStr, type: act.type },
          visitorCounts: new Map(),
          athleteSet: new Set(),
        };
        cellMap.set(h3, acc);
        newHexes += 1;
        exp.firstDiscoveries += 1;
      } else if (acc.lastVisit.team !== act.team) {
        flippedHexes += 1;
      }

      if (act.team === "Srikar") {
        acc.srikarVisits += 1;
        acc.srikarEffort += act.effort;
      } else if (act.team === "Ravi") {
        acc.raviVisits += 1;
        acc.raviEffort += act.effort;
      }
      acc.totalVisits += 1;
      acc.lastVisit = { name: act.name, team: act.team, dateStr: act.dateStr, type: act.type };
      acc.athleteSet.add(act.name);

      const vc = acc.visitorCounts.get(act.name);
      if (vc) vc.count += 1;
      else acc.visitorCounts.set(act.name, { name: act.name, team: act.team, count: 1 });

      if (!exp.hexSet.has(h3)) {
        exp.hexSet.add(h3);
        exp.areaKm2 += acc.areaKm2;
      }
      exp.latSum += acc.lat;
      exp.lonSum += acc.lon;
      exp.ptCount += 1;

      actLatSum += acc.lat;
      actLonSum += acc.lon;
    }

    eventsAsc.push({
      id: act.id,
      name: act.name,
      team: act.team,
      type: act.type,
      dateStr: act.dateStr,
      distanceKm: act.distanceKm,
      effort: act.effort,
      newHexes,
      flippedHexes,
      totalHexes: cells.length,
      centroid: [actLonSum / cells.length, actLatSum / cells.length],
    });
  }

  let srikarHexes = 0;
  let srikarKm2 = 0;
  let raviHexes = 0;
  let raviKm2 = 0;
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
      if (acc.srikarVisits > acc.raviVisits) owner = "Srikar";
      else if (acc.raviVisits > acc.srikarVisits) owner = "Ravi";
      else owner = "Contested";
    } else if (mode === "turf_koth") {
      owner = acc.lastVisit.team === "Srikar" ? "Srikar" : "Ravi";
    } else {
      owner = "Cleared";
    }

    if (owner === "Srikar") {
      srikarHexes += 1;
      srikarKm2 += acc.areaKm2;
    } else if (owner === "Ravi") {
      raviHexes += 1;
      raviKm2 += acc.areaKm2;
    } else if (owner === "Contested") {
      contestedHexes += 1;
      contestedKm2 += acc.areaKm2;
    }

    const visitorsSorted = Array.from(acc.visitorCounts.values()).sort((a, b) => b.count - a.count);
    const visitorsText = visitorsSorted
      .slice(0, 4)
      .map((v) => `${v.name} (${v.count})`)
      .join(", ");
    const visitTier: 0 | 1 | 2 | 3 =
      acc.totalVisits >= 5 ? 3 : acc.totalVisits >= 3 ? 2 : acc.totalVisits >= 2 ? 1 : 0;

    const ring = cellToBoundary(acc.h3, true).map(([lon, lat]) => [lon, lat] as [number, number]);
    const isFilteredOut = filterAthlete !== null && !acc.athleteSet.has(filterAthlete);

    features.push({
      type: "Feature",
      properties: {
        h3: acc.h3,
        owner,
        totalVisits: acc.totalVisits,
        srikarVisits: acc.srikarVisits,
        raviVisits: acc.raviVisits,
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

  if (lats.length > 0) {
    allBounds = [
      [Math.min(...lons), Math.min(...lats)],
      [Math.max(...lons), Math.max(...lats)],
    ];

    // Prefer Auckland cluster if present, otherwise pick the densest 2deg x 2deg cluster
    const aklLats: number[] = [];
    const aklLons: number[] = [];
    const buckets = new Map<string, { lats: number[]; lons: number[] }>();
    for (let i = 0; i < lats.length; i++) {
      if (Math.abs(lats[i] - -36.8485) <= 1.2 && Math.abs(lons[i] - 174.7633) <= 1.2) {
        aklLats.push(lats[i]);
        aklLons.push(lons[i]);
      }
      const key = `${Math.floor(lats[i] / 2)}_${Math.floor(lons[i] / 2)}`;
      let b = buckets.get(key);
      if (!b) {
        b = { lats: [], lons: [] };
        buckets.set(key, b);
      }
      b.lats.push(lats[i]);
      b.lons.push(lons[i]);
    }

    if (aklLats.length > 0) {
      primaryBounds = [
        [Math.min(...aklLons), Math.min(...aklLats)],
        [Math.max(...aklLons), Math.max(...aklLats)],
      ];
    } else {
      let best: { lats: number[]; lons: number[] } | null = null;
      for (const b of buckets.values()) {
        if (!best || b.lats.length > best.lats.length) best = b;
      }
      if (best && best.lats.length > 0) {
        primaryBounds = [
          [Math.min(...best.lons), Math.min(...best.lats)],
          [Math.max(...best.lons), Math.max(...best.lats)],
        ];
      } else {
        primaryBounds = allBounds;
      }
    }
  }

  const fogMaskGeoJson =
    mode === "fog" && allBounds ? buildFogMask(allCellIds, allBounds) : null;

  const explorers: TerritoryExplorer[] = Array.from(explorerAgg.values())
    .map((e) => ({
      name: e.name,
      team: e.team,
      uniqueHexes: e.hexSet.size,
      areaKm2: Number(e.areaKm2.toFixed(2)),
      firstDiscoveries: e.firstDiscoveries,
      activitiesCount: e.activitiesCount,
      centroid: [e.lonSum / Math.max(1, e.ptCount), e.latSum / Math.max(1, e.ptCount)] as [
        number,
        number,
      ],
    }))
    .sort((a, b) => b.uniqueHexes - a.uniqueHexes || b.firstDiscoveries - a.firstDiscoveries);

  return {
    hexGeoJson: { type: "FeatureCollection", features },
    fogMaskGeoJson,
    totals: {
      srikarHexes,
      srikarKm2: Number(srikarKm2.toFixed(2)),
      raviHexes,
      raviKm2: Number(raviKm2.toFixed(2)),
      contestedHexes,
      contestedKm2: Number(contestedKm2.toFixed(2)),
      totalHexes: cellMap.size,
      totalKm2: Number(totalKm2.toFixed(2)),
    },
    explorers,
    recentEvents: [...eventsAsc].reverse().slice(0, 15),
    primaryBounds,
    allBounds,
    maxVisits,
  };
}
