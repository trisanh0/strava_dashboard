import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { ArrowUpRight, HelpCircle, LocateFixed, X } from "lucide-react";
import { MapHelpModal } from "../components/MapHelpModal";
import { Card, EmptyState, SegmentedControl } from "../components/ui";
import { formatDateDisplay, formatEffort } from "../lib/metrics";
import {
  type SeasonConfig,
  getTeamColor,
  getTeamLabel,
  getTeamMapRamp,
  getTeamShortLabel,
  isTeamSeason,
} from "../lib/seasons";
import {
  LOCKED_RESOLUTION,
  type TerritoryDataset,
  type TerritoryMode,
  computeMonthlyTerritoryRounds,
  computeTerritoryState,
  loadTerritoryData,
} from "../lib/territory";

type MapViewMode = "territory" | "heatmap" | "fog";
type TerritoryRule = "turf_visits" | "turf_koth";

interface TerritoryViewProps {
  season: SeasonConfig;
  isDark: boolean;
  me?: string | null;
  myTeam?: string | null;
  refreshNonce?: number;
  onOpenAthlete: (athlete: string) => void;
}

const EMPTY_FC: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const hexWord = (n: number) => (n === 1 ? "hex" : "hexes");

function buildOwnerColorExpression(
  season: SeasonConfig,
  isDark: boolean,
  contestedRamp: [string, string, string, string],
  fallbackColor: string,
): maplibregl.ExpressionSpecification {
  const contestedExpr: maplibregl.ExpressionSpecification = [
    "match",
    ["get", "visitTier"],
    0,
    contestedRamp[0],
    1,
    contestedRamp[1],
    2,
    contestedRamp[2],
    contestedRamp[3],
  ];
  if (season.teams.length === 0) return fallbackColor as unknown as maplibregl.ExpressionSpecification;
  const branches: unknown[] = [];
  for (const team of season.teams) {
    const ramp = getTeamMapRamp(team.id, isDark, season);
    branches.push(team.id, [
      "match",
      ["get", "visitTier"],
      0,
      ramp[0],
      1,
      ramp[1],
      2,
      ramp[2],
      ramp[3],
    ]);
  }
  return [
    "match",
    ["get", "owner"],
    ...branches,
    "Contested",
    contestedExpr,
    fallbackColor,
  ] as unknown as maplibregl.ExpressionSpecification;
}

export function TerritoryView({
  season,
  isDark,
  me = null,
  myTeam = null,
  refreshNonce = 0,
  onOpenAthlete,
}: TerritoryViewProps) {
  const [dataset, setDataset] = useState<TerritoryDataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const hasTeams = isTeamSeason(season);
  const [viewMode, setViewMode] = useState<MapViewMode>(() =>
    isTeamSeason(season) ? "territory" : "heatmap",
  );
  const [territoryRule, setTerritoryRule] = useState<TerritoryRule>("turf_visits");
  const [selectedMonth, setSelectedMonth] = useState<string | "all" | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const handleCloseHelp = useCallback(() => setHelpOpen(false), []);
  const [fogBasemap, setFogBasemap] = useState<"satellite" | "map">("satellite");
  const [filterAthlete, setFilterAthlete] = useState<string | null>(null);
  const [filterTeam, setFilterTeam] = useState<string | null>(null);
  const [readyMap, setReadyMap] = useState<maplibregl.Map | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const cameraRef = useRef<{ center: [number, number]; zoom: number } | null>(null);
  const activeMonthBtnRef = useRef<HTMLButtonElement | null>(null);
  const fogCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fogDrawParamsRef = useRef<{
    enabled: boolean;
    isDark: boolean;
    satellite: boolean;
    routes: Array<{ name: string; team: string; bbox: [number, number, number, number]; coords: [number, number][] }>;
    filterAthlete: string | null;
    filterTeam: string | null;
  }>({ enabled: false, isDark, satellite: true, routes: [], filterAthlete: null, filterTeam: null });
  const initialFitDoneRef = useRef(false);

  // Clear stale quick filters when switching active profile or season
  useEffect(() => {
    setFilterAthlete(null);
    setFilterTeam(null);
  }, [me, myTeam]);

  useEffect(() => {
    setViewMode(hasTeams ? "territory" : "heatmap");
    setSelectedMonth(null);
    setFilterAthlete(null);
    setFilterTeam(null);
    initialFitDoneRef.current = false;
  }, [season.year, hasTeams]);

  const resolvedViewMode: MapViewMode =
    !hasTeams && viewMode === "territory" ? "heatmap" : viewMode;
  const routeScope: number | "all" =
    resolvedViewMode === "territory" && hasTeams ? season.year : "all";

  useEffect(() => {
    initialFitDoneRef.current = false;
  }, [routeScope]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const fallbackPath = routeScope === "all" ? "/routes-2026.json" : season.routesFallback;
    loadTerritoryData(routeScope, refreshNonce > 0, fallbackPath)
      .then((data) => {
        if (!active) return;
        setDataset(data);
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load territory data.");
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [routeScope, season.routesFallback, refreshNonce]);

  const datasetHasRoutes = useMemo(
    () => Boolean(dataset?.activities.some((a) => a.coords && a.coords.length >= 2)),
    [dataset],
  );

  const monthlySummary = useMemo(
    () =>
      dataset && routeScope !== "all"
        ? computeMonthlyTerritoryRounds(dataset, territoryRule, season, LOCKED_RESOLUTION)
        : null,
    [dataset, routeScope, territoryRule, season],
  );

  const resolvedMonth =
    selectedMonth === "all"
      ? null
      : (selectedMonth ?? monthlySummary?.latestActiveMonth ?? null);

  // Keep the active month pill scrolled into view on narrow screens
  useEffect(() => {
    if (resolvedViewMode === "territory" && resolvedMonth && activeMonthBtnRef.current) {
      activeMonthBtnRef.current.scrollIntoView({
        inline: "nearest",
        block: "nearest",
      });
    }
  }, [resolvedViewMode, resolvedMonth]);

  const effectiveMode: TerritoryMode =
    resolvedViewMode === "heatmap"
      ? !loading && !datasetHasRoutes
        ? "fog"
        : "heatmap"
      : resolvedViewMode === "fog"
        ? "fog"
        : territoryRule;

  const activeMonthFilter = resolvedViewMode === "territory" ? resolvedMonth : null;

  const state = useMemo(
    () =>
      dataset
        ? computeTerritoryState(
            dataset,
            effectiveMode,
            filterAthlete,
            season,
            LOCKED_RESOLUTION,
            filterTeam,
            activeMonthFilter,
          )
        : null,
    [dataset, effectiveMode, filterAthlete, season, filterTeam, activeMonthFilter],
  );

  const hasRoutes = datasetHasRoutes;

  const teamA = season.teams[0];
  const teamB = season.teams[1];
  const teamAId = teamA?.id ?? "";
  const teamBId = teamB?.id ?? "";
  const teamAColor = teamAId ? getTeamColor(teamAId, isDark, season) : isDark ? "#F97316" : "#EA580C";
  const teamBColor = teamBId ? getTeamColor(teamBId, isDark, season) : isDark ? "#3B82F6" : "#2563EB";
  const contestedColor = isDark ? "#64748b" : "#475569";
  const fogEdgeColor = isDark ? "#38bdf8" : "#0284c7";
  const heatmapGlowColor = "#f97316";
  const heatmapCoreColor = isDark ? "#fb923c" : "#ea580c";
  const hoverStroke = isDark ? "#f8fafc" : "#0f172a";

  const styleUrl = isDark
    ? "https://tiles.openfreemap.org/styles/dark"
    : "https://tiles.openfreemap.org/styles/positron";

  const canMountMap = !loading && !error && Boolean(dataset) && Boolean(state);

  // Initialize MapLibre instance (re-created only on theme switch or container remount)
  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || !canMountMap) return;

    let cancelled = false;
    setReadyMap(null);
    const map = new maplibregl.Map({
      container: el,
      style: styleUrl,
      center: cameraRef.current?.center ?? [174.7633, -36.8485],
      zoom: cameraRef.current?.zoom ?? 10.6,
      pitch: 0,
      bearing: 0,
      attributionControl: { compact: true },
    });

    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    const fogCanvas = document.createElement("canvas");
    fogCanvas.style.position = "absolute";
    fogCanvas.style.inset = "0";
    fogCanvas.style.width = "100%";
    fogCanvas.style.height = "100%";
    fogCanvas.style.pointerEvents = "none";
    fogCanvas.style.zIndex = "1";
    fogCanvas.style.display = "none";
    map.getCanvasContainer().appendChild(fogCanvas);
    fogCanvasRef.current = fogCanvas;

    const drawFog = () => {
      const canvas = fogCanvasRef.current;
      const params = fogDrawParamsRef.current;
      if (!canvas) return;
      if (!params.enabled) {
        canvas.style.display = "none";
        return;
      }
      canvas.style.display = "block";
      const rect = map.getCanvas().getBoundingClientRect();
      const width = rect.width;
      const height = rect.height;
      if (width <= 0 || height <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = params.satellite
        ? "rgba(12, 20, 34, 0.58)"
        : params.isDark
          ? "rgba(2, 6, 14, 0.68)"
          : "rgba(15, 23, 42, 0.48)";
      ctx.fillRect(0, 0, width, height);

      const center = map.getCenter();
      const zoom = map.getZoom();
      const metersPerPx =
        (156543.03392 * Math.cos((center.lat * Math.PI) / 180)) / Math.pow(2, zoom);
      const coreWidthPx = Math.max(5, Math.min(48, 55 / Math.max(0.01, metersPerPx)));

      const bounds = map.getBounds();
      const pad = 0.02;
      const vMinLon = bounds.getWest() - pad;
      const vMaxLon = bounds.getEast() + pad;
      const vMinLat = bounds.getSouth() - pad;
      const vMaxLat = bounds.getNorth() + pad;

      const path = new Path2D();
      let hasAny = false;
      const filter = params.filterAthlete;
      const teamFilter = params.filterTeam;

      for (const route of params.routes) {
        if (filter !== null && route.name !== filter) continue;
        if (teamFilter !== null && route.team !== teamFilter) continue;
        const [rMinLon, rMinLat, rMaxLon, rMaxLat] = route.bbox;
        if (rMaxLon < vMinLon || rMinLon > vMaxLon || rMaxLat < vMinLat || rMinLat > vMaxLat) {
          continue;
        }
        const coords = route.coords;
        if (coords.length < 2) continue;

        let lastX = -1e9;
        let lastY = -1e9;
        let moved = false;
        for (let i = 0; i < coords.length; i++) {
          const p = map.project(coords[i]);
          if (i === 0) {
            path.moveTo(p.x, p.y);
            lastX = p.x;
            lastY = p.y;
            moved = true;
            hasAny = true;
          } else {
            const dx = p.x - lastX;
            const dy = p.y - lastY;
            if (i === coords.length - 1 || dx * dx + dy * dy >= 2.25) {
              path.lineTo(p.x, p.y);
              lastX = p.x;
              lastY = p.y;
            }
          }
        }
        if (!moved) continue;
      }

      if (hasAny) {
        ctx.globalCompositeOperation = "destination-out";
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.lineWidth = coreWidthPx * 1.55;
        ctx.strokeStyle = "rgba(0,0,0,0.45)";
        ctx.stroke(path);
        ctx.lineWidth = coreWidthPx;
        ctx.strokeStyle = "rgba(0,0,0,1)";
        ctx.stroke(path);
      }
    };

    map.on("render", drawFog);

    const ro = new ResizeObserver(() => {
      map.resize();
      map.triggerRepaint();
    });
    ro.observe(el);

    const popup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 10,
      maxWidth: "240px",
    });

    map.on("load", () => {
      if (cancelled) return;
      map.addSource("esri-satellite", {
        type: "raster",
        tiles: [
          "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        ],
        tileSize: 256,
        maxzoom: 19,
        attribution: "Tiles © Esri, Maxar, Earthstar Geographics",
      });
      map.addLayer({
        id: "satellite-imagery",
        type: "raster",
        source: "esri-satellite",
        layout: { visibility: "none" },
        paint: { "raster-opacity": 1 },
      });

      map.addSource("esri-labels", {
        type: "raster",
        tiles: [
          "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
        ],
        tileSize: 256,
        maxzoom: 19,
      });
      map.addLayer({
        id: "satellite-labels",
        type: "raster",
        source: "esri-labels",
        layout: { visibility: "none" },
        paint: { "raster-opacity": 0.75 },
      });

      map.addSource("territory-hexes", {
        type: "geojson",
        data: EMPTY_FC,
      });
      map.addSource("territory-routes", {
        type: "geojson",
        data: EMPTY_FC,
      });
      map.addSource("territory-fog", {
        type: "geojson",
        data: EMPTY_FC,
      });

      const contestedRamp: [string, string, string, string] = isDark
        ? ["#334155", "#475569", "#64748b", "#94a3b8"]
        : ["#cbd5e1", "#94a3b8", "#64748b", "#334155"];

      const ownerColorExpr = buildOwnerColorExpression(season, isDark, contestedRamp, fogEdgeColor);

      // 2D hex fill layer shaded by visit density
      map.addLayer({
        id: "hex-fill",
        type: "fill",
        source: "territory-hexes",
        paint: {
          "fill-color": ownerColorExpr,
          "fill-opacity": [
            "case",
            ["get", "isFilteredOut"],
            0.07,
            isDark
              ? ["match", ["get", "visitTier"], 0, 0.34, 1, 0.52, 2, 0.7, 0.86]
              : ["match", ["get", "visitTier"], 0, 0.42, 1, 0.58, 2, 0.72, 0.86],
          ],
        },
      });

      // Subtle hex grid lines
      map.addLayer({
        id: "hex-outline",
        type: "line",
        source: "territory-hexes",
        paint: {
          "line-color": isDark ? "rgba(255,255,255,0.22)" : "rgba(15,23,42,0.22)",
          "line-width": 0.7,
          "line-opacity": ["case", ["get", "isFilteredOut"], 0.15, 0.85],
        },
      });

      // Street-level route heatmap layers (all-time unified ramp, light strokes)
      map.addLayer({
        id: "routes-glow",
        type: "line",
        source: "territory-routes",
        layout: {
          visibility: "none",
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": heatmapGlowColor,
          "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2.6, 15, 5.8],
          "line-blur": 2.5,
          "line-opacity": [
            "case",
            ["get", "isFilteredOut"],
            0.01,
            ["get", "isFocused"],
            isDark ? 0.2 : 0.14,
            isDark ? 0.065 : 0.05,
          ],
        },
      });

      map.addLayer({
        id: "routes-core",
        type: "line",
        source: "territory-routes",
        layout: {
          visibility: "none",
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": heatmapCoreColor,
          "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.85, 15, 1.8],
          "line-opacity": [
            "case",
            ["get", "isFilteredOut"],
            0.015,
            ["get", "isFocused"],
            isDark ? 0.58 : 0.52,
            isDark ? 0.17 : 0.15,
          ],
        },
      });

      // Fog of World veil
      map.addLayer({
        id: "fog-mask",
        type: "fill",
        source: "territory-fog",
        layout: { visibility: "none" },
        paint: {
          "fill-color": isDark ? "#020408" : "#0f172a",
          "fill-opacity": isDark ? 0.86 : 0.62,
        },
      });

      // Cleared hex luminous tint & border in Fog mode
      map.addLayer({
        id: "fog-cleared-fill",
        type: "fill",
        source: "territory-hexes",
        layout: { visibility: "none" },
        paint: {
          "fill-color": fogEdgeColor,
          "fill-opacity": ["case", ["get", "isFilteredOut"], 0.03, isDark ? 0.16 : 0.12],
        },
      });
      map.addLayer({
        id: "fog-edge-line",
        type: "line",
        source: "territory-hexes",
        layout: { visibility: "none" },
        paint: {
          "line-color": fogEdgeColor,
          "line-width": 1.1,
          "line-opacity": ["case", ["get", "isFilteredOut"], 0.08, isDark ? 0.68 : 0.58],
        },
      });

      // Invisible hit target layer for reliable hover popups in hex modes
      map.addLayer({
        id: "hex-hit",
        type: "fill",
        source: "territory-hexes",
        paint: {
          "fill-color": "#000000",
          "fill-opacity": 0.001,
        },
      });

      // Hover highlight border
      map.addLayer({
        id: "hex-hover-line",
        type: "line",
        source: "territory-hexes",
        filter: ["==", ["get", "h3"], ""],
        paint: {
          "line-color": hoverStroke,
          "line-width": 2,
        },
      });

      map.on("mousemove", "hex-hit", (e) => {
        const feat = e.features?.[0];
        if (!feat || !feat.properties) return;
        const p = feat.properties as Record<string, string | number>;
        map.getCanvas().style.cursor = "pointer";
        map.setFilter("hex-hover-line", ["==", ["get", "h3"], String(p.h3 ?? "")]);

        const box = document.createElement("div");
        const title = document.createElement("div");
        title.style.fontWeight = "600";
        title.textContent =
          p.owner === "Cleared"
            ? "Explored"
            : p.owner === "Contested"
              ? "Contested"
              : getTeamLabel(String(p.owner), season);
        box.appendChild(title);

        const visits = document.createElement("div");
        visits.style.opacity = "0.85";
        visits.style.marginTop = "2px";
        visits.textContent = String(p.visitsSummary ?? `${p.totalVisits} total`);
        box.appendChild(visits);

        const area = document.createElement("div");
        area.style.opacity = "0.7";
        area.textContent = `Area: ${Number(p.areaKm2).toFixed(3)} km²`;
        box.appendChild(area);

        if (p.visitorsText) {
          const vis = document.createElement("div");
          vis.style.marginTop = "4px";
          vis.style.opacity = "0.8";
          vis.textContent = `Visitors: ${p.visitorsText}`;
          box.appendChild(vis);
        }

        const dates = document.createElement("div");
        dates.style.marginTop = "4px";
        dates.style.fontSize = "10.5px";
        dates.style.opacity = "0.65";
        dates.textContent = `First: ${p.firstText} | Last: ${p.lastText}`;
        box.appendChild(dates);

        popup.setLngLat(e.lngLat).setDOMContent(box).addTo(map);
      });

      map.on("mouseleave", "hex-hit", () => {
        map.getCanvas().style.cursor = "";
        map.setFilter("hex-hover-line", ["==", ["get", "h3"], ""]);
        popup.remove();
      });

      setReadyMap(map);
    });

    return () => {
      cancelled = true;
      const c = map.getCenter();
      cameraRef.current = { center: [c.lng, c.lat], zoom: map.getZoom() };
      map.off("render", drawFog);
      fogCanvas.remove();
      fogCanvasRef.current = null;
      popup.remove();
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      setReadyMap(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleUrl, isDark, canMountMap]);

  // Update GeoJSON sources, layer visibility, and smooth canvas fog params whenever data/mode changes
  useEffect(() => {
    const map = readyMap;
    if (!map || map !== mapRef.current || !state) return;

    const hexSrc = map.getSource("territory-hexes") as maplibregl.GeoJSONSource | undefined;
    if (!hexSrc) return;
    const routesSrc = map.getSource("territory-routes") as maplibregl.GeoJSONSource | undefined;
    const fogSrc = map.getSource("territory-fog") as maplibregl.GeoJSONSource | undefined;
    hexSrc.setData(state.hexGeoJson);
    routesSrc?.setData(state.routesGeoJson);
    fogSrc?.setData(state.fogMaskGeoJson ?? EMPTY_FC);

    const isFog = effectiveMode === "fog";
    const isSmoothFog = isFog && hasRoutes;
    const isHexFog = isFog && !hasRoutes;
    const isHeatmap = effectiveMode === "heatmap";
    const isHexTurf = !isFog && !isHeatmap;
    const showSatellite = isFog && fogBasemap === "satellite";

    map.setLayoutProperty("satellite-imagery", "visibility", showSatellite ? "visible" : "none");
    map.setLayoutProperty("satellite-labels", "visibility", showSatellite ? "visible" : "none");
    map.setLayoutProperty("hex-fill", "visibility", isHexTurf ? "visible" : "none");
    map.setLayoutProperty("hex-outline", "visibility", isHexTurf ? "visible" : "none");
    map.setLayoutProperty("routes-glow", "visibility", isHeatmap ? "visible" : "none");
    map.setLayoutProperty("routes-core", "visibility", isHeatmap ? "visible" : "none");
    map.setLayoutProperty("fog-mask", "visibility", isHexFog ? "visible" : "none");
    map.setLayoutProperty("fog-cleared-fill", "visibility", isHexFog ? "visible" : "none");
    map.setLayoutProperty("fog-edge-line", "visibility", isHexFog ? "visible" : "none");
    map.setLayoutProperty("hex-hit", "visibility", isHeatmap || isSmoothFog ? "none" : "visible");
    map.setLayoutProperty("hex-hover-line", "visibility", isHeatmap || isSmoothFog ? "none" : "visible");

    fogDrawParamsRef.current = {
      enabled: isSmoothFog,
      isDark,
      satellite: showSatellite,
      routes: state.fogRoutes,
      filterAthlete,
      filterTeam,
    };
    map.triggerRepaint();

    if (!initialFitDoneRef.current && state.primaryBounds) {
      initialFitDoneRef.current = true;
      map.fitBounds(state.primaryBounds, {
        padding: { top: 48, bottom: 44, left: 44, right: 44 },
        maxZoom: 12.8,
        duration: 0,
      });
    }
  }, [readyMap, state, effectiveMode, hasRoutes, isDark, filterAthlete, filterTeam, fogBasemap]);

  // Update hex colors when season or theme changes on a mounted map
  useEffect(() => {
    const map = readyMap;
    if (!map || map !== mapRef.current || !map.isStyleLoaded()) return;
    if (!map.getLayer("hex-fill")) return;
    const contestedRamp: [string, string, string, string] = isDark
      ? ["#334155", "#475569", "#64748b", "#94a3b8"]
      : ["#cbd5e1", "#94a3b8", "#64748b", "#334155"];
    map.setPaintProperty(
      "hex-fill",
      "fill-color",
      buildOwnerColorExpression(season, isDark, contestedRamp, fogEdgeColor),
    );
  }, [readyMap, season, isDark, fogEdgeColor]);

  // Update Heatmap route palette when theme changes on a mounted map
  useEffect(() => {
    const map = readyMap;
    if (!map || map !== mapRef.current || !map.isStyleLoaded()) return;
    if (!map.getLayer("routes-glow") || !map.getLayer("routes-core")) return;

    map.setPaintProperty("routes-glow", "line-color", heatmapGlowColor);
    map.setPaintProperty("routes-glow", "line-width", ["interpolate", ["linear"], ["zoom"], 10, 2.6, 15, 5.8]);
    map.setPaintProperty("routes-glow", "line-blur", 2.5);
    map.setPaintProperty("routes-glow", "line-opacity", [
      "case",
      ["get", "isFilteredOut"],
      0.01,
      ["get", "isFocused"],
      isDark ? 0.2 : 0.14,
      isDark ? 0.065 : 0.05,
    ]);
    map.setPaintProperty("routes-core", "line-color", heatmapCoreColor);
    map.setPaintProperty("routes-core", "line-width", ["interpolate", ["linear"], ["zoom"], 10, 0.85, 15, 1.8]);
    map.setPaintProperty("routes-core", "line-opacity", [
      "case",
      ["get", "isFilteredOut"],
      0.015,
      ["get", "isFocused"],
      isDark ? 0.58 : 0.52,
      isDark ? 0.17 : 0.15,
    ]);
  }, [readyMap, isDark, heatmapGlowColor, heatmapCoreColor]);

  const flyToBounds = (bounds: [[number, number], [number, number]] | null) => {
    const map = mapRef.current;
    if (!map || !bounds) return;
    map.fitBounds(bounds, {
      padding: { top: 48, bottom: 44, left: 44, right: 44 },
      maxZoom: 12.8,
      duration: 800,
    });
  };

  const flyToPoint = (centroid: [number, number], zoom = 12.2) => {
    const map = mapRef.current;
    if (!map) return;
    map.flyTo({
      center: centroid,
      zoom,
      pitch: 0,
      duration: 800,
    });
  };

  const modeOptions: Array<{ value: MapViewMode; label: string }> = [
    ...(hasTeams ? [{ value: "territory" as const, label: "Territory" }] : []),
    ...(resolvedViewMode === "territory" || datasetHasRoutes || loading
      ? [{ value: "heatmap" as const, label: "Heatmap" }]
      : []),
    { value: "fog", label: "Fog of World" },
  ];

  const renderHeader = (headerSubtitle: string) => (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[var(--text)] sm:text-2xl">
          Map
        </h1>
        <p className="mt-0.5 text-xs text-[var(--text-muted)]">{headerSubtitle}</p>
      </div>

      <div className="flex items-center gap-2">
        <SegmentedControl
          value={
            resolvedViewMode === "heatmap" && !loading && !datasetHasRoutes
              ? hasTeams
                ? "territory"
                : "fog"
              : resolvedViewMode
          }
          onChange={(m) => setViewMode(m)}
          options={modeOptions}
        />
        <button
          type="button"
          onClick={() => setHelpOpen(true)}
          aria-label="How the map works"
          title="How the map works"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)]"
        >
          <HelpCircle className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  if (loading) {
    return (
      <div className="space-y-5">
        {renderHeader("Loading GPS routes...")}
        <div className="flex min-h-[360px] items-center justify-center font-mono-num text-xs uppercase tracking-wider text-[var(--text-subtle)]">
          Loading map...
        </div>
        <MapHelpModal open={helpOpen} onClose={handleCloseHelp} season={season} />
      </div>
    );
  }

  if (error || !dataset || !state) {
    return (
      <div className="space-y-5">
        {renderHeader(
          routeScope === "all"
            ? "0 GPS routes logged yet"
            : `No ${season.year} GPS routes yet`,
        )}
        <EmptyState
          message={
            error ??
            (routeScope === "all"
              ? "No GPS route data is available yet."
              : `No ${season.year} GPS routes logged yet. Switch to Heatmap or Fog of World to view all-time routes.`)
          }
        />
        <MapHelpModal open={helpOpen} onClose={handleCloseHelp} season={season} />
      </div>
    );
  }

  const { totals, explorers, recentEvents, clusters } = state;
  const datasetYear = dataset.dateRange.start
    ? Number(dataset.dateRange.start.slice(0, 4)) || season.year
    : season.year;
  const activeRound =
    activeMonthFilter && monthlySummary
      ? monthlySummary.rounds.find((r) => r.month === activeMonthFilter) ?? null
      : null;
  const periodLabel = activeRound
    ? `${activeRound.shortLabel} ${datasetYear}`
    : `All ${datasetYear}`;
  const meExplorer = me ? explorers.find((e) => e.name === me) ?? null : null;
  const hasMyTeam =
    resolvedViewMode === "territory" &&
    hasTeams &&
    Boolean(myTeam && explorers.some((e) => e.team === myTeam));
  const quickScope: "all" | "team" | "me" =
    filterAthlete && me && filterAthlete === me
      ? "me"
      : filterTeam && myTeam && filterTeam === myTeam
        ? "team"
        : "all";
  const teamAHexes = totals.hexesByTeam[teamAId] ?? 0;
  const teamAKm2 = totals.km2ByTeam[teamAId] ?? 0;
  const teamBHexes = totals.hexesByTeam[teamBId] ?? 0;
  const teamBKm2 = totals.km2ByTeam[teamBId] ?? 0;
  const totalControlled =
    season.teams.reduce((sum, t) => sum + (totals.hexesByTeam[t.id] ?? 0), 0) +
      totals.contestedHexes || 1;
  const aPct = (teamAHexes / totalControlled) * 100;
  const cPct = (totals.contestedHexes / totalControlled) * 100;
  const bPct = (teamBHexes / totalControlled) * 100;
  const maxExplorerMetric = Math.max(
    ...explorers.map((e) => (effectiveMode === "heatmap" ? e.activitiesCount : e.uniqueHexes)),
    1,
  );

  const subtitle =
    !dataset.dateRange.start
      ? "0 GPS routes logged yet"
      : routeScope === "all"
        ? `All-time · ${dataset.gpsActivities.toLocaleString("en-US")} GPS routes · ${formatDateDisplay(dataset.dateRange.start)} to ${formatDateDisplay(dataset.dateRange.end)}`
        : activeMonthFilter && state.dateRange.start
          ? `${state.filteredActivityCount.toLocaleString("en-US")} GPS routes · ${periodLabel}`
          : `${dataset.gpsActivities.toLocaleString("en-US")} GPS routes · ${formatDateDisplay(dataset.dateRange.start)} to ${formatDateDisplay(dataset.dateRange.end)}`;

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      {renderHeader(subtitle)}

      {/* Scoreboard Strip */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
        {effectiveMode === "fog" ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <div className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
                Area Cleared
              </div>
              <div className="mt-0.5 text-2xl font-bold tabular-nums text-[var(--text)]">
                {totals.totalKm2.toFixed(1)} km²
              </div>
            </div>
            <div>
              <div className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
                Hexes
              </div>
              <div className="mt-0.5 text-2xl font-bold tabular-nums text-[var(--text)]">
                {totals.totalHexes.toLocaleString("en-US")}
              </div>
            </div>
            <div>
              <div className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
                GPS Routes
              </div>
              <div className="mt-0.5 text-2xl font-bold tabular-nums text-[var(--text)]">
                {dataset.gpsActivities}
              </div>
            </div>
            <div>
              <div className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
                Most Hexes
              </div>
              <div className="mt-0.5 text-2xl font-bold text-[var(--text)]">
                {explorers[0]?.name ?? "-"}
              </div>
            </div>
          </div>
        ) : effectiveMode === "heatmap" ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <div className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
                GPS Routes
              </div>
              <div className="mt-0.5 text-2xl font-bold tabular-nums text-[var(--text)]">
                {state.routeCount.toLocaleString("en-US")}
              </div>
            </div>
            <div>
              <div className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
                Total Distance
              </div>
              <div className="mt-0.5 text-2xl font-bold tabular-nums text-[var(--text)]">
                {state.totalRouteDistanceKm.toLocaleString("en-US", {
                  maximumFractionDigits: 0,
                })}{" "}
                km
              </div>
            </div>
            <div>
              <div className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
                Athletes
              </div>
              <div className="mt-0.5 text-2xl font-bold tabular-nums text-[var(--text)]">
                {explorers.length}
              </div>
            </div>
            <div>
              <div className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
                Most Routes
              </div>
              <div className="mt-0.5 text-2xl font-bold text-[var(--text)]">
                {explorers[0]?.name ?? "-"}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Monthly rounds scoreboard + pill strip */}
            {monthlySummary && (
              <div className="space-y-2.5 border-b border-[var(--border)] pb-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-num text-[10px] font-medium uppercase tracking-wider text-[var(--text-subtle)]">
                    Monthly Rounds
                  </span>
                  <div className="flex flex-wrap items-center gap-3 text-xs font-semibold tabular-nums text-[var(--text)]">
                    {season.teams.map((t) => (
                      <span key={t.id} className="inline-flex items-center gap-1.5">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: getTeamColor(t.id, isDark, season) }}
                        />
                        {t.shortLabel} {monthlySummary.monthsWonByTeam[t.id] ?? 0}
                      </span>
                    ))}
                    {monthlySummary.tiedMonths > 0 && (
                      <span className="text-[var(--text-muted)]">
                        {monthlySummary.tiedMonths} tied
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  <button
                    type="button"
                    onClick={() => setSelectedMonth("all")}
                    className={`shrink-0 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      resolvedMonth === null
                        ? "border-[var(--border-strong)] bg-[var(--surface-subtle)] text-[var(--text)]"
                        : "border-transparent text-[var(--text-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"
                    }`}
                  >
                    All {datasetYear}
                  </button>
                  {monthlySummary.rounds.map((round) => {
                    const active = resolvedMonth === round.month;
                    const disabled = round.activitiesCount === 0;
                    const dotColor =
                      round.winner && round.winner !== "Tie"
                        ? getTeamColor(round.winner, isDark, season)
                        : contestedColor;
                    const tooltipSummary = season.teams
                      .map((t) => `${t.shortLabel} ${round.hexesByTeam[t.id] ?? 0}`)
                      .join(" vs ");
                    return (
                      <button
                        key={round.month}
                        ref={active ? activeMonthBtnRef : null}
                        type="button"
                        disabled={disabled}
                        onClick={() => setSelectedMonth(round.month)}
                        title={
                          disabled
                            ? `${round.shortLabel}: no routes`
                            : `${round.shortLabel}: ${tooltipSummary}`
                        }
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                          disabled
                            ? "cursor-not-allowed border-transparent text-[var(--text-subtle)] opacity-45"
                            : active
                              ? "border-[var(--border-strong)] bg-[var(--surface-subtle)] text-[var(--text)]"
                              : "border-transparent text-[var(--text-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"
                        }`}
                      >
                        {round.winner !== null && (
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: dotColor }}
                          />
                        )}
                        {round.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Selected round / All year hex control bar */}
            <div className="space-y-2.5">
              <div className="grid grid-cols-3 items-end gap-3">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-muted)]">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: teamAColor }} />
                    {teamA ? teamA.label : "Team A"}
                  </div>
                  <div className="mt-0.5 text-xl font-bold tabular-nums text-[var(--text)] sm:text-2xl">
                    {teamAHexes}
                    <span className="ml-1.5 hidden text-xs font-medium text-[var(--text-muted)] sm:inline">
                      {hexWord(teamAHexes)} · {teamAKm2.toFixed(1)} km²
                    </span>
                  </div>
                </div>

                <div className="text-center">
                  <div className="font-mono-num whitespace-nowrap text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
                    <span className="hidden sm:inline">{periodLabel} · </span>
                    {effectiveMode === "turf_visits" ? "Contested" : "Total"}
                  </div>
                  <div className="mt-0.5 font-mono-num text-sm font-semibold text-[var(--text-muted)]">
                    {effectiveMode === "turf_visits"
                      ? `${totals.contestedHexes} ${hexWord(totals.contestedHexes)}`
                      : `${totals.totalHexes} ${hexWord(totals.totalHexes)}`}
                  </div>
                </div>

                <div className="text-right">
                  <div className="inline-flex items-center justify-end gap-1.5 text-xs font-semibold text-[var(--text-muted)]">
                    {teamB ? teamB.label : "Team B"}
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: teamBColor }} />
                  </div>
                  <div className="mt-0.5 text-xl font-bold tabular-nums text-[var(--text)] sm:text-2xl">
                    {teamBHexes}
                    <span className="ml-1.5 hidden text-xs font-medium text-[var(--text-muted)] sm:inline">
                      {hexWord(teamBHexes)} · {teamBKm2.toFixed(1)} km²
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                <div
                  className="h-full transition-[width] duration-300"
                  style={{ width: `${aPct}%`, backgroundColor: teamAColor }}
                />
                {effectiveMode === "turf_visits" && cPct > 0 && (
                  <div
                    className="h-full transition-[width] duration-300"
                    style={{ width: `${cPct}%`, backgroundColor: contestedColor }}
                  />
                )}
                <div
                  className="h-full transition-[width] duration-300"
                  style={{ width: `${bPct}%`, backgroundColor: teamBColor }}
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Main MapLibre Canvas */}
      <section className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
            {resolvedViewMode === "territory" && hasTeams && (
              <SegmentedControl
                value={territoryRule}
                onChange={(v) => setTerritoryRule(v)}
                options={[
                  { value: "turf_visits", label: "Most visits" },
                  { value: "turf_koth", label: "Last visit" },
                ]}
              />
            )}
            {effectiveMode === "fog" && (
              <SegmentedControl
                value={fogBasemap}
                onChange={(v) => setFogBasemap(v)}
                options={[
                  { value: "satellite", label: "Satellite" },
                  { value: "map", label: "Map" },
                ]}
              />
            )}
            {(meExplorer || hasMyTeam) && (
              <SegmentedControl
                value={quickScope}
                onChange={(v) => {
                  if (v === "all") {
                    setFilterAthlete(null);
                    setFilterTeam(null);
                  } else if (v === "team" && myTeam) {
                    setFilterAthlete(null);
                    setFilterTeam(myTeam);
                  } else if (v === "me" && meExplorer) {
                    setFilterTeam(null);
                    setFilterAthlete(meExplorer.name);
                    flyToPoint(meExplorer.centroid, 12.1);
                  }
                }}
                options={[
                  { value: "all", label: "All" },
                  ...(hasMyTeam ? [{ value: "team" as const, label: "My team" }] : []),
                  ...(meExplorer ? [{ value: "me" as const, label: "Me" }] : []),
                ]}
              />
            )}
            {filterAthlete && filterAthlete !== me && (
              <button
                type="button"
                onClick={() => setFilterAthlete(null)}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text)]"
              >
                Filter: {filterAthlete}
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {clusters.length > 0 && (
              <div className="relative inline-flex items-center">
                <LocateFixed className="pointer-events-none absolute left-2 h-3 w-3 text-[var(--text-subtle)]" />
                <select
                  aria-label="Jump to area"
                  value=""
                  onChange={(e) => {
                    const target = clusters.find((c) => c.label === e.target.value);
                    if (target) flyToBounds(target.bounds);
                  }}
                  className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] py-1 pl-6 pr-2 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)] focus:outline-none"
                >
                  <option value="" disabled>
                    Jump to area
                  </option>
                  {clusters.map((cluster) => (
                    <option key={cluster.label} value={cluster.label}>
                      {cluster.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button
              type="button"
              onClick={() => flyToBounds(state.allBounds)}
              className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)]"
            >
              Fit all
            </button>
          </div>
        </div>

        <div className="relative h-[400px] w-full sm:h-[520px]">
          <div ref={mapContainerRef} className="h-full w-full" />

          {/* Legend overlay */}
          <div className="pointer-events-none absolute left-3 top-3 z-10 flex max-w-[calc(100%-3.75rem)] flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-[var(--border)] bg-[var(--surface)]/92 px-2.5 py-1.5 text-[11px] text-[var(--text-muted)]">
            {effectiveMode === "fog" ? (
              hasRoutes ? (
                <>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm border border-[var(--border-strong)] bg-transparent" />
                    Cleared
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-slate-900/75" />
                    Unexplored
                  </span>
                </>
              ) : (
                <>
                  <span className="flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 rounded-sm border"
                      style={{ borderColor: fogEdgeColor, backgroundColor: "transparent" }}
                    />
                    Cleared
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-slate-900/75" />
                    Unexplored
                  </span>
                </>
              )
            ) : effectiveMode === "heatmap" ? (
              <>
                <span className="flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-sm"
                    style={{ backgroundColor: heatmapCoreColor }}
                  />
                  All-time routes
                </span>
                <span className="text-[var(--text-subtle)]">Brighter means more routes</span>
              </>
            ) : (
              <>
                {season.teams.map((t) => (
                  <span key={t.id} className="flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 rounded-sm"
                      style={{ backgroundColor: getTeamColor(t.id, isDark, season) }}
                    />
                    {getTeamShortLabel(t.id, season)}
                  </span>
                ))}
                {effectiveMode === "turf_visits" && (
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: contestedColor }} />
                    Contested
                  </span>
                )}
                <span className="flex items-center gap-1 text-[var(--text-subtle)]">
                  <span>1</span>
                  {(isDark
                    ? ["#334155", "#475569", "#64748b", "#94a3b8"]
                    : ["#cbd5e1", "#94a3b8", "#64748b", "#334155"]
                  ).map((c, i) => (
                    <span
                      key={c}
                      className="h-2.5 w-2.5 rounded-[2px]"
                      style={{
                        backgroundColor: c,
                        opacity: isDark
                          ? [0.38, 0.54, 0.72, 0.88][i]
                          : [0.45, 0.6, 0.74, 0.88][i],
                      }}
                    />
                  ))}
                  <span>5+ visits</span>
                </span>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Bottom Balanced Bento: Standings + Recent Activities */}
      <div className="grid gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--text)]">Standings</h2>
            <span className="text-[11px] text-[var(--text-subtle)]">
              Click a row to filter map
            </span>
          </div>

          <div className="divide-y divide-[var(--border)]">
            {explorers.map((exp, idx) => {
              const color =
                effectiveMode === "heatmap"
                  ? heatmapCoreColor
                  : effectiveMode === "fog"
                    ? fogEdgeColor
                    : getTeamColor(exp.team, isDark, season);
              const primaryValue = effectiveMode === "heatmap" ? exp.activitiesCount : exp.uniqueHexes;
              const pct = Math.max(3, (primaryValue / maxExplorerMetric) * 100);
              const active = filterAthlete === exp.name;
              return (
                <div
                  key={exp.name}
                  className={`flex items-center gap-2 rounded-md px-1.5 py-2 transition-colors ${
                    active ? "bg-[var(--surface-hover)]" : "hover:bg-[var(--surface-subtle)]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (active) {
                        setFilterAthlete(null);
                        setFilterTeam(null);
                      } else {
                        setFilterTeam(null);
                        setFilterAthlete(exp.name);
                        flyToPoint(exp.centroid, 12.1);
                      }
                    }}
                    className="grid flex-1 grid-cols-[24px_86px_minmax(0,1fr)_auto] items-center gap-2.5 text-left"
                  >
                    <span className="font-mono-num text-[11px] text-[var(--text-subtle)]">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-3.5 w-[3px] shrink-0 rounded-full"
                        style={{ backgroundColor: color }}
                      />
                      <span className="truncate text-xs font-semibold text-[var(--text)]">
                        {exp.name}
                      </span>
                    </span>
                    <div className="hidden h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)] sm:block">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${pct}%`, backgroundColor: color }}
                      />
                    </div>
                    <div className="text-right tabular-nums">
                      {effectiveMode === "heatmap" ? (
                        <>
                          <div className="text-xs font-semibold text-[var(--text)]">
                            {exp.activitiesCount} routes
                          </div>
                          <div className="text-[10px] text-[var(--text-subtle)]">
                            {exp.distanceKm.toFixed(0)} km · {exp.uniqueHexes} hexes
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="text-xs font-semibold text-[var(--text)]">
                            {exp.uniqueHexes} hexes
                          </div>
                          <div className="text-[10px] text-[var(--text-subtle)]">
                            {exp.areaKm2.toFixed(1)} km² · {exp.firstDiscoveries} new
                          </div>
                        </>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenAthlete(exp.name)}
                    title={`Open ${exp.name}'s profile`}
                    aria-label={`Open ${exp.name}'s profile`}
                    className="rounded p-1 text-[var(--text-subtle)] hover:bg-[var(--surface)] hover:text-[var(--text)]"
                  >
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </Card>

        <Card className="lg:col-span-5">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--text)]">Recent Activities</h2>
            <span className="text-[11px] text-[var(--text-subtle)]">
              {filterAthlete
                ? `${filterAthlete} · click to zoom`
                  : filterTeam
                    ? `${getTeamLabel(filterTeam, season)} · click to zoom`
                    : "Click to zoom"}
            </span>
          </div>

          <div className="max-h-[420px] divide-y divide-[var(--border)] overflow-y-auto pr-1">
            {recentEvents.map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => flyToPoint(ev.centroid, 12.6)}
                className="flex w-full items-center justify-between gap-3 py-2.5 text-left transition-colors hover:bg-[var(--surface-subtle)]"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className="h-4 w-[3px] shrink-0 rounded-full"
                    style={{
                      backgroundColor:
                        effectiveMode === "heatmap"
                          ? heatmapCoreColor
                          : effectiveMode === "fog"
                            ? fogEdgeColor
                            : getTeamColor(ev.team, isDark, season),
                    }}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-[var(--text)]">
                      {ev.name} · {ev.title || ev.type}
                    </div>
                    <div className="font-mono-num text-[10px] text-[var(--text-subtle)]">
                      {formatDateDisplay(ev.dateStr)} · {ev.type} · {ev.distanceKm.toFixed(1)} km ·{" "}
                      {formatEffort(ev.effort)} eff
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono-num text-[10.5px]">
                  <div className="font-semibold text-[var(--text)]">+{ev.newHexes} new</div>
                  {ev.flippedHexes > 0 && (
                    <div className="text-[var(--text-muted)]">{ev.flippedHexes} flipped</div>
                  )}
                </div>
              </button>
            ))}
          </div>
        </Card>
      </div>

      <MapHelpModal open={helpOpen} onClose={handleCloseHelp} season={season} />
    </div>
  );
}
