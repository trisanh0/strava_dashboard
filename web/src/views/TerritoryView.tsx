import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { ArrowUpRight, HelpCircle, Loader2, Locate, LocateFixed, X } from "lucide-react";
import { MapHelpModal } from "../components/MapHelpModal";
import { AthleteAvatar } from "../components/AthleteAvatar";
import { EmptyState, SegmentedControl } from "../components/ui";
import { MAP_STYLES } from "../lib/constants";
import { DEFAULT_MAP_CENTER } from "../lib/geo";
import { type Activity } from "../lib/data";
import { HEAT_LUT_DARK, HEAT_LUT_LIGHT, heatmapRouteAlpha } from "../lib/heatmap";
import { type RouteLoop, computeRouteLoops } from "../lib/loops";
import { formatDateDisplay, formatDuration, formatEffort, formatPace } from "../lib/metrics";
import { type LightRouteActivity, decodePolyline } from "../lib/polyline";
import { useUserLocation } from "../lib/useUserLocation";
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
  type TerritoryFogRoute,
  type TerritoryMode,
  computeMonthlyTerritoryRounds,
  computeTerritoryState,
  loadTerritoryData,
} from "../lib/territory";

type MapViewMode = "territory" | "heatmap" | "fog";
type TerritoryRule = "turf_visits" | "turf_koth";

interface TerritoryViewProps {
  season: SeasonConfig;
  allActivities?: Activity[];
  isDark: boolean;
  me?: string | null;
  myTeam?: string | null;
  refreshNonce?: number;
  onOpenAthlete: (athlete: string) => void;
  highlightRoute?: LightRouteActivity | null;
  onSelectHighlightRoute?: (route: LightRouteActivity) => void;
  onClearHighlightRoute?: () => void;
  initialMapTarget?: { center: [number, number]; zoom: number } | null;
  onConsumeInitialMapTarget?: () => void;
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
  allActivities = [],
  isDark,
  me = null,
  myTeam = null,
  refreshNonce = 0,
  onOpenAthlete,
  highlightRoute = null,
  onSelectHighlightRoute,
  onClearHighlightRoute,
  initialMapTarget = null,
  onConsumeInitialMapTarget,
}: TerritoryViewProps) {
  const [dataset, setDataset] = useState<TerritoryDataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [locNoticeDismissed, setLocNoticeDismissed] = useState(false);
  const [selectedLoopId, setSelectedLoopId] = useState<string | null>(null);
  const [viewportBbox, setViewportBbox] = useState<[number, number, number, number] | null>(null);

  const { coords: userCoords, status: locStatus, error: locError, locate: locateUser } =
    useUserLocation();

  const hasTeams = isTeamSeason(season);
  const [viewMode, setViewMode] = useState<MapViewMode>(() =>
    highlightRoute || initialMapTarget ? "heatmap" : isTeamSeason(season) ? "territory" : "heatmap",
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
  const localHighlightIdRef = useRef<string | null>(null);
  const cameraRef = useRef<{ center: [number, number]; zoom: number } | null>(null);
  const monthStripRef = useRef<HTMLDivElement | null>(null);
  const activeMonthBtnRef = useRef<HTMLButtonElement | null>(null);
  const fogCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fogDrawParamsRef = useRef<{
    mode: "none" | "fog" | "heatmap";
    isDark: boolean;
    satellite: boolean;
    routes: TerritoryFogRoute[];
    filterAthlete: string | null;
    filterTeam: string | null;
    hasHighlight: boolean;
  }>({
    mode: "none",
    isDark,
    satellite: true,
    routes: [],
    filterAthlete: null,
    filterTeam: null,
    hasHighlight: false,
  });
  const initialFitDoneRef = useRef(false);
  const preserveViewportRef = useRef(false);
  const pendingFlyToUserRef = useRef(false);
  const pendingMapTargetRef = useRef<{ center: [number, number]; zoom: number } | null>(
    initialMapTarget,
  );

  useEffect(() => {
    if (!initialMapTarget) return;
    pendingMapTargetRef.current = initialMapTarget;
    setViewMode("heatmap");
    setFilterAthlete(null);
    setFilterTeam(null);
    initialFitDoneRef.current = true;
    if (mapRef.current) {
      mapRef.current.stop();
      mapRef.current.jumpTo({
        center: initialMapTarget.center,
        zoom: initialMapTarget.zoom,
        pitch: 0,
      });
      pendingMapTargetRef.current = null;
      onConsumeInitialMapTarget?.();
    }
  }, [initialMapTarget, onConsumeInitialMapTarget]);

  // Clear stale quick filters when switching active profile or season
  useEffect(() => {
    setFilterAthlete(null);
    setFilterTeam(null);
  }, [me, myTeam]);

  const prevSeasonRef = useRef(season.year);
  useEffect(() => {
    if (prevSeasonRef.current === season.year) return;
    prevSeasonRef.current = season.year;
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

  // Auto-switch to Heatmap when jumping here with a highlighted route from outside TerritoryView
  useEffect(() => {
    if (!highlightRoute) {
      localHighlightIdRef.current = null;
      return;
    }
    if (localHighlightIdRef.current === highlightRoute.id) {
      return;
    }
    setViewMode("heatmap");
    setFilterAthlete(null);
    setFilterTeam(null);
  }, [highlightRoute]);

  useEffect(() => {
    initialFitDoneRef.current = false;
  }, [routeScope]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const fallbackPath = routeScope === "all" ? "/routes-2026.json" : season.routesFallback;
    loadTerritoryData(routeScope, refreshNonce, fallbackPath)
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

  const activitiesById = useMemo(() => {
    const map = new Map<string, TerritoryDataset["activities"][number]>();
    if (!dataset) return map;
    for (const act of dataset.activities) {
      map.set(act.id, act);
    }
    return map;
  }, [dataset]);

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

  // Keep the active month pill scrolled into view on narrow screens without shifting page scroll
  useEffect(() => {
    if (resolvedViewMode !== "territory" || !resolvedMonth || loading) return;
    const raf = requestAnimationFrame(() => {
      const strip = monthStripRef.current;
      const btn = activeMonthBtnRef.current;
      if (!strip || !btn || strip.scrollWidth <= strip.clientWidth) return;
      const stripRect = strip.getBoundingClientRect();
      const btnRect = btn.getBoundingClientRect();
      const targetLeft =
        btnRect.left - stripRect.left + strip.scrollLeft - (strip.clientWidth - btnRect.width) / 2;
      const maxLeft = Math.max(0, strip.scrollWidth - strip.clientWidth);
      strip.scrollLeft = Math.min(maxLeft, Math.max(0, targetLeft));
    });
    return () => cancelAnimationFrame(raf);
  }, [resolvedViewMode, resolvedMonth, loading, routeScope, monthlySummary]);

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
  const contestedColor = isDark ? "#71717a" : "#52525b";
  const fogEdgeColor = isDark ? "#38bdf8" : "#0284c7";
  const heatmapGlowColor = "#f43f5e";
  const heatmapCoreColor = isDark ? "#fb7185" : "#e11d48";
  const hoverStroke = isDark ? "#fafafa" : "#09090b";

  const styleUrl = isDark ? MAP_STYLES.dark : MAP_STYLES.light;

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
      center:
        pendingMapTargetRef.current?.center ??
        cameraRef.current?.center ??
        DEFAULT_MAP_CENTER,
      zoom: pendingMapTargetRef.current?.zoom ?? cameraRef.current?.zoom ?? 10.6,
      pitch: 0,
      bearing: 0,
      attributionControl: { compact: true },
    });

    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    const fogCanvas = document.createElement("canvas");
    fogCanvasRef.current = fogCanvas;
    let lastUploadKey = "";
    let hasUploadedTexture = false;

    const buildRenderKey = (isMoving: boolean): string => {
      const p = fogDrawParamsRef.current;
      const c = map.getCenter();
      const rect = map.getCanvas().getBoundingClientRect();
      return [
        p.mode,
        p.isDark ? 1 : 0,
        p.satellite ? 1 : 0,
        p.filterAthlete ?? "",
        p.filterTeam ?? "",
        p.routes.length,
        isMoving ? 1 : 0,
        c.lng.toFixed(5),
        c.lat.toFixed(5),
        map.getZoom().toFixed(3),
        map.getBearing().toFixed(1),
        map.getPitch().toFixed(1),
        Math.round(rect.width),
        Math.round(rect.height),
      ].join("|");
    };

    const drawFog = (isMoving: boolean): "skip" | "draw" | "upload" => {
      const canvas = fogCanvasRef.current;
      const params = fogDrawParamsRef.current;
      if (!canvas || params.mode === "none") return "skip";

      const key = buildRenderKey(isMoving);
      if (hasUploadedTexture && key === lastUploadKey) {
        return "draw";
      }

      const rect = map.getCanvas().getBoundingClientRect();
      const width = rect.width;
      const height = rect.height;
      if (width <= 0 || height <= 0) return "skip";

      if (params.mode === "heatmap") {
        // Render grayscale density ONLY; the WebGL fragment shader performs LUT colorization on GPU
        const maxDim = isMoving ? 520 : 800;
        const scale = Math.min(1, maxDim / Math.max(width, height));
        const targetW = Math.max(1, Math.round(width * scale));
        const targetH = Math.max(1, Math.round(height * scale));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const hctx = canvas.getContext("2d");
        if (!hctx) return "skip";

        hctx.setTransform(1, 0, 0, 1, 0, 0);
        hctx.clearRect(0, 0, targetW, targetH);

        const center = map.getCenter();
        const zoom = map.getZoom();
        const useFastMerc = map.getBearing() === 0 && map.getPitch() === 0;
        const worldSize = 512 * Math.pow(2, zoom);
        const centerMx = center.lng / 360 + 0.5;
        const cSin = Math.sin(
          (Math.max(-85.051129, Math.min(85.051129, center.lat)) * Math.PI) / 180,
        );
        const centerMy = 0.5 - Math.log((1 + cSin) / (1 - cSin)) / (4 * Math.PI);
        const halfW = width / 2;
        const halfH = height / 2;

        const bounds = map.getBounds();
        const pad = 0.02;
        const vMinLon = bounds.getWest() - pad;
        const vMaxLon = bounds.getEast() + pad;
        const vMinLat = bounds.getSouth() - pad;
        const vMaxLat = bounds.getNorth() + pad;

        const visible: TerritoryFogRoute[] = [];
        for (const route of params.routes) {
          if (params.filterAthlete !== null && route.name !== params.filterAthlete) continue;
          if (params.filterTeam !== null && route.team !== params.filterTeam) continue;
          const [rMinLon, rMinLat, rMaxLon, rMaxLat] = route.bbox;
          if (rMaxLon < vMinLon || rMinLon > vMaxLon || rMaxLat < vMinLat || rMinLat > vMaxLat) {
            continue;
          }
          if (route.coords.length >= 2) visible.push(route);
        }
        if (visible.length === 0) {
          lastUploadKey = key;
          hasUploadedTexture = false;
          return "skip";
        }

        const coreAlpha = heatmapRouteAlpha(visible.length);
        const glowAlpha = coreAlpha * 0.42;
        const coreWidth = Math.max(1.2, Math.min(2.8, 0.9 + (zoom - 10) * 0.34)) * scale;
        const glowWidth = coreWidth * 2.8;
        const glowStyle = `rgba(0,0,0,${glowAlpha.toFixed(4)})`;
        const coreStyle = `rgba(0,0,0,${coreAlpha.toFixed(4)})`;
        const minSegSq = isMoving ? 4.5 : 2.25;

        hctx.lineCap = "round";
        hctx.lineJoin = "round";

        for (const route of visible) {
          const coords = route.coords;
          const merc = route.merc;
          const len = coords.length;
          hctx.beginPath();
          let lastX = -1e9;
          let lastY = -1e9;
          for (let i = 0; i < len; i++) {
            let x: number;
            let y: number;
            if (useFastMerc) {
              let dmx = merc[i][0] - centerMx;
              if (dmx > 0.5) dmx -= 1;
              else if (dmx < -0.5) dmx += 1;
              x = (halfW + dmx * worldSize) * scale;
              y = (halfH + (merc[i][1] - centerMy) * worldSize) * scale;
            } else {
              const p = map.project(coords[i]);
              x = p.x * scale;
              y = p.y * scale;
            }
            if (i === 0) {
              hctx.moveTo(x, y);
              lastX = x;
              lastY = y;
            } else {
              const dx = x - lastX;
              const dy = y - lastY;
              if (i === len - 1 || dx * dx + dy * dy >= minSegSq) {
                hctx.lineTo(x, y);
                lastX = x;
                lastY = y;
              }
            }
          }
          hctx.strokeStyle = glowStyle;
          hctx.lineWidth = glowWidth;
          hctx.stroke();

          hctx.strokeStyle = coreStyle;
          hctx.lineWidth = coreWidth;
          hctx.stroke();
        }

        lastUploadKey = key;
        hasUploadedTexture = true;
        return "upload";
      }

      // Soft-feathered Fog of World: cap DPR slightly lower while panning on 3x Retina displays
      const dpr = Math.min(window.devicePixelRatio || 1, isMoving ? 1.15 : 1.5);
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) return "skip";

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = params.satellite
        ? "rgba(10, 18, 34, 0.66)"
        : params.isDark
          ? "rgba(2, 6, 14, 0.74)"
          : "rgba(15, 23, 42, 0.56)";
      ctx.fillRect(0, 0, width, height);

      const center = map.getCenter();
      const zoom = map.getZoom();
      const metersPerPx =
        (156543.03392 * Math.cos((center.lat * Math.PI) / 180)) / Math.pow(2, zoom);
      const coreWidthPx = Math.max(5, Math.min(48, 55 / Math.max(0.01, metersPerPx)));

      const useFastMerc = map.getBearing() === 0 && map.getPitch() === 0;
      const worldSize = 512 * Math.pow(2, zoom);
      const centerMx = center.lng / 360 + 0.5;
      const cSin = Math.sin(
        (Math.max(-85.051129, Math.min(85.051129, center.lat)) * Math.PI) / 180,
      );
      const centerMy = 0.5 - Math.log((1 + cSin) / (1 - cSin)) / (4 * Math.PI);
      const halfW = width / 2;
      const halfH = height / 2;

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
        const merc = route.merc;
        const len = coords.length;
        if (len < 2) continue;

        let lastX = -1e9;
        let lastY = -1e9;
        for (let i = 0; i < len; i++) {
          let x: number;
          let y: number;
          if (useFastMerc) {
            let dmx = merc[i][0] - centerMx;
            if (dmx > 0.5) dmx -= 1;
            else if (dmx < -0.5) dmx += 1;
            x = halfW + dmx * worldSize;
            y = halfH + (merc[i][1] - centerMy) * worldSize;
          } else {
            const p = map.project(coords[i]);
            x = p.x;
            y = p.y;
          }
          if (i === 0) {
            path.moveTo(x, y);
            lastX = x;
            lastY = y;
            hasAny = true;
          } else {
            const dx = x - lastX;
            const dy = y - lastY;
            if (i === len - 1 || dx * dx + dy * dy >= 2.25) {
              path.lineTo(x, y);
              lastX = x;
              lastY = y;
            }
          }
        }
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
      lastUploadKey = key;
      hasUploadedTexture = true;
      return "upload";
    };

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

      // Screen-space Fog / Thermal Heatmap custom WebGL layer inserted below labels and highlighted routes
      let fogProgram: WebGLProgram | null = null;
      let fogBuffer: WebGLBuffer | null = null;
      let fogTexture: WebGLTexture | null = null;
      let lutDarkTex: WebGLTexture | null = null;
      let lutLightTex: WebGLTexture | null = null;
      let fogAPos = -1;
      let fogUTex: WebGLUniformLocation | null = null;
      let fogULut: WebGLUniformLocation | null = null;
      let fogUMode: WebGLUniformLocation | null = null;
      let fogUDim: WebGLUniformLocation | null = null;

      const createLutTexture = (gl: WebGLRenderingContext | WebGL2RenderingContext, data: Uint8Array) => {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
        return tex;
      };

      const fogCustomLayer: maplibregl.CustomLayerInterface = {
        id: "fog-canvas-layer",
        type: "custom",
        renderingMode: "2d",
        onAdd(_m, gl) {
          const vsSrc =
            "attribute vec2 a_pos; varying vec2 v_uv; void main() { v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5); gl_Position = vec4(a_pos, 0.0, 1.0); }";
          const fsSrc = [
            "precision mediump float;",
            "uniform sampler2D u_tex;",
            "uniform sampler2D u_lut;",
            "uniform float u_mode;",
            "uniform float u_dim;",
            "varying vec2 v_uv;",
            "void main() {",
            "  vec4 raw = texture2D(u_tex, v_uv);",
            "  if (u_mode > 0.5) {",
            "    float d = raw.a;",
            "    if (d <= 0.002) discard;",
            "    vec4 c = texture2D(u_lut, vec2(d, 0.5));",
            "    float a = c.a * u_dim;",
            "    gl_FragColor = vec4(c.rgb * a, a);",
            "  } else {",
            "    gl_FragColor = raw;",
            "  }",
            "}",
          ].join("\n");
          const vs = gl.createShader(gl.VERTEX_SHADER)!;
          gl.shaderSource(vs, vsSrc);
          gl.compileShader(vs);
          const fs = gl.createShader(gl.FRAGMENT_SHADER)!;
          gl.shaderSource(fs, fsSrc);
          gl.compileShader(fs);
          const prog = gl.createProgram()!;
          gl.attachShader(prog, vs);
          gl.attachShader(prog, fs);
          gl.linkProgram(prog);
          gl.deleteShader(vs);
          gl.deleteShader(fs);
          fogProgram = prog;
          fogAPos = gl.getAttribLocation(prog, "a_pos");
          fogUTex = gl.getUniformLocation(prog, "u_tex");
          fogULut = gl.getUniformLocation(prog, "u_lut");
          fogUMode = gl.getUniformLocation(prog, "u_mode");
          fogUDim = gl.getUniformLocation(prog, "u_dim");

          fogBuffer = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, fogBuffer);
          gl.bufferData(
            gl.ARRAY_BUFFER,
            new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
            gl.STATIC_DRAW,
          );

          fogTexture = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, fogTexture);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

          lutDarkTex = createLutTexture(gl, HEAT_LUT_DARK);
          lutLightTex = createLutTexture(gl, HEAT_LUT_LIGHT);
        },
        render(gl) {
          if (!fogProgram || !fogBuffer || !fogTexture) return;
          const isMoving = map.isMoving();
          const status = drawFog(isMoving);
          if (status === "skip") return;

          const p = fogDrawParamsRef.current;
          gl.useProgram(fogProgram);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, p.isDark ? lutDarkTex : lutLightTex);
          gl.uniform1i(fogULut, 1);

          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, fogTexture);
          if (status === "upload") {
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fogCanvas);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          }
          gl.uniform1i(fogUTex, 0);

          gl.uniform1f(fogUMode, p.mode === "heatmap" ? 1.0 : 0.0);
          gl.uniform1f(fogUDim, p.mode === "heatmap" && p.hasHighlight ? 0.28 : 1.0);

          gl.bindBuffer(gl.ARRAY_BUFFER, fogBuffer);
          gl.enableVertexAttribArray(fogAPos);
          gl.vertexAttribPointer(fogAPos, 2, gl.FLOAT, false, 0, 0);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        },
        onRemove(_m, gl) {
          if (lutLightTex) gl.deleteTexture(lutLightTex);
          if (lutDarkTex) gl.deleteTexture(lutDarkTex);
          if (fogTexture) gl.deleteTexture(fogTexture);
          if (fogBuffer) gl.deleteBuffer(fogBuffer);
          if (fogProgram) gl.deleteProgram(fogProgram);
          lutLightTex = null;
          lutDarkTex = null;
          fogTexture = null;
          fogBuffer = null;
          fogProgram = null;
        },
      };
      map.addLayer(fogCustomLayer, "satellite-labels");
      const syncViewportBbox = () => {
        if (preserveViewportRef.current) return;
        const b = map.getBounds();
        setViewportBbox([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
      };
      map.on("movestart", (e) => {
        if (e.originalEvent) {
          preserveViewportRef.current = false;
        }
      });
      map.on("moveend", () => {
        map.triggerRepaint();
        syncViewportBbox();
      });
      syncViewportBbox();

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
      map.addSource("highlighted-route", {
        type: "geojson",
        data: EMPTY_FC,
      });
      map.addSource("user-location", {
        type: "geojson",
        data: EMPTY_FC,
      });

      const contestedRamp: [string, string, string, string] = isDark
        ? ["#3f3f46", "#52525b", "#71717a", "#a1a1aa"]
        : ["#d4d4d8", "#a1a1aa", "#71717a", "#3f3f46"];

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
            ["get", "isFocused"],
            isDark ? 0.22 : 0.16,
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
            ["get", "isFocused"],
            isDark ? 0.64 : 0.56,
            isDark ? 0.18 : 0.16,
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

      // Highlighted single route overlay (renders above both Heatmap routes and Territory hexes)
      map.addLayer({
        id: "highlighted-route-glow",
        type: "line",
        source: "highlighted-route",
        layout: {
          visibility: "none",
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": "#f43f5e",
          "line-width": 11,
          "line-blur": 5,
          "line-opacity": 0.45,
        },
      });
      map.addLayer({
        id: "highlighted-route-casing",
        type: "line",
        source: "highlighted-route",
        layout: {
          visibility: "none",
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": isDark ? "#0a0a0c" : "#ffffff",
          "line-width": 6.5,
          "line-opacity": 0.92,
        },
      });
      map.addLayer({
        id: "highlighted-route-core",
        type: "line",
        source: "highlighted-route",
        layout: {
          visibility: "none",
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": "#f43f5e",
          "line-width": 3.8,
          "line-opacity": 1,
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

      // Live client-side user location dot (always rendered above hexes, heatmap, fog, and routes)
      map.addLayer({
        id: "user-location-halo",
        type: "circle",
        source: "user-location",
        paint: {
          "circle-radius": 15,
          "circle-color": isDark ? "#3b82f6" : "#2563eb",
          "circle-opacity": isDark ? 0.25 : 0.2,
          "circle-pitch-alignment": "map",
        },
      });
      map.addLayer({
        id: "user-location-dot",
        type: "circle",
        source: "user-location",
        paint: {
          "circle-radius": 6,
          "circle-color": isDark ? "#3b82f6" : "#2563eb",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2,
          "circle-pitch-alignment": "map",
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
    const isFog = effectiveMode === "fog";
    const isSmoothFog = isFog && hasRoutes;
    const isHexFog = isFog && !hasRoutes;
    const isHeatmap = effectiveMode === "heatmap";
    const isHexTurf = !isFog && !isHeatmap;
    const showSatellite = isFog && fogBasemap === "satellite";

    // Only push GeoJSON into MapLibre's worker when those layers are actually visible
    hexSrc.setData(isHexTurf || isHexFog ? state.hexGeoJson : EMPTY_FC);
    routesSrc?.setData(EMPTY_FC);
    fogSrc?.setData(isHexFog ? (state.fogMaskGeoJson ?? EMPTY_FC) : EMPTY_FC);

    map.setLayoutProperty("satellite-imagery", "visibility", showSatellite ? "visible" : "none");
    map.setLayoutProperty("satellite-labels", "visibility", showSatellite ? "visible" : "none");
    map.setLayoutProperty("hex-fill", "visibility", isHexTurf ? "visible" : "none");
    map.setLayoutProperty("hex-outline", "visibility", isHexTurf ? "visible" : "none");
    map.setLayoutProperty("routes-glow", "visibility", "none");
    map.setLayoutProperty("routes-core", "visibility", "none");
    map.setLayoutProperty("fog-mask", "visibility", isHexFog ? "visible" : "none");
    map.setLayoutProperty("fog-cleared-fill", "visibility", isHexFog ? "visible" : "none");
    map.setLayoutProperty("fog-edge-line", "visibility", isHexFog ? "visible" : "none");
    map.setLayoutProperty("hex-hit", "visibility", isHeatmap || isSmoothFog ? "none" : "visible");
    map.setLayoutProperty("hex-hover-line", "visibility", isHeatmap || isSmoothFog ? "none" : "visible");

    fogDrawParamsRef.current = {
      mode: isSmoothFog ? "fog" : isHeatmap ? "heatmap" : "none",
      isDark,
      satellite: showSatellite,
      routes: state.fogRoutes,
      filterAthlete,
      filterTeam,
      hasHighlight: Boolean(highlightRoute),
    };
    map.triggerRepaint();

    if (pendingMapTargetRef.current) {
      const target = pendingMapTargetRef.current;
      pendingMapTargetRef.current = null;
      initialFitDoneRef.current = true;
      map.jumpTo({ center: target.center, zoom: target.zoom, pitch: 0 });
      onConsumeInitialMapTarget?.();
    } else if (!initialFitDoneRef.current && !highlightRoute && state.primaryBounds) {
      initialFitDoneRef.current = true;
      map.fitBounds(state.primaryBounds, {
        padding: { top: 48, bottom: 44, left: 44, right: 44 },
        maxZoom: 12.8,
        duration: 0,
      });
    }
  }, [
    readyMap,
    state,
    effectiveMode,
    hasRoutes,
    isDark,
    filterAthlete,
    filterTeam,
    fogBasemap,
    highlightRoute,
    onConsumeInitialMapTarget,
  ]);

  // Sync live client-side user location dot onto MapLibre
  useEffect(() => {
    const map = readyMap;
    if (!map || map !== mapRef.current) return;
    const src = map.getSource("user-location") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    if (!userCoords || locStatus !== "granted") {
      if (locStatus === "denied" || locStatus === "unavailable" || locStatus === "error") {
        pendingFlyToUserRef.current = false;
      }
      src.setData(EMPTY_FC);
      return;
    }

    src.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: { type: "Point", coordinates: userCoords },
        },
      ],
    });

    if (pendingFlyToUserRef.current) {
      pendingFlyToUserRef.current = false;
      initialFitDoneRef.current = true;
      map.stop();
      map.flyTo({
        center: userCoords,
        zoom: Math.max(map.getZoom(), 13.5),
        pitch: 0,
        duration: 800,
      });
    }
  }, [readyMap, userCoords, locStatus]);

  useEffect(() => {
    if (locError) setLocNoticeDismissed(false);
  }, [locError]);

  const handleLocateClick = useCallback(() => {
    setLocNoticeDismissed(false);
    preserveViewportRef.current = false;
    if (locStatus === "granted" && userCoords) {
      const map = mapRef.current;
      if (!map) return;
      initialFitDoneRef.current = true;
      map.stop();
      map.flyTo({
        center: userCoords,
        zoom: Math.max(map.getZoom(), 13.5),
        pitch: 0,
        duration: 800,
      });
      return;
    }
    pendingFlyToUserRef.current = true;
    locateUser();
  }, [locStatus, userCoords, locateUser]);

  // Update hex colors when season or theme changes on a mounted map
  useEffect(() => {
    const map = readyMap;
    if (!map || map !== mapRef.current) return;
    if (!map.getLayer("hex-fill")) return;
    const contestedRamp: [string, string, string, string] = isDark
      ? ["#3f3f46", "#52525b", "#71717a", "#a1a1aa"]
      : ["#d4d4d8", "#a1a1aa", "#71717a", "#3f3f46"];
    map.setPaintProperty(
      "hex-fill",
      "fill-color",
      buildOwnerColorExpression(season, isDark, contestedRamp, fogEdgeColor),
    );
  }, [readyMap, season, isDark, fogEdgeColor]);

  // Update Heatmap route palette when theme or highlight state changes on a mounted map
  useEffect(() => {
    const map = readyMap;
    if (!map || map !== mapRef.current) return;
    if (!map.getLayer("routes-glow") || !map.getLayer("routes-core")) return;

    map.setPaintProperty("routes-glow", "line-color", heatmapGlowColor);
    map.setPaintProperty("routes-glow", "line-width", [
      "interpolate",
      ["linear"],
      ["zoom"],
      10,
      2.6,
      15,
      5.8,
    ]);
    map.setPaintProperty("routes-glow", "line-blur", 2.5);
    map.setPaintProperty(
      "routes-glow",
      "line-opacity",
      highlightRoute
        ? 0.025
        : ["case", ["get", "isFocused"], isDark ? 0.22 : 0.16, isDark ? 0.065 : 0.05],
    );
    map.setPaintProperty("routes-core", "line-color", heatmapCoreColor);
    map.setPaintProperty("routes-core", "line-width", [
      "interpolate",
      ["linear"],
      ["zoom"],
      10,
      0.85,
      15,
      1.8,
    ]);
    map.setPaintProperty(
      "routes-core",
      "line-opacity",
      highlightRoute
        ? 0.09
        : ["case", ["get", "isFocused"], isDark ? 0.64 : 0.56, isDark ? 0.18 : 0.16],
    );
  }, [readyMap, isDark, heatmapGlowColor, heatmapCoreColor, highlightRoute]);

  const computeRouteBounds = useCallback(
    (poly: string): [[number, number], [number, number]] | null => {
      const coords = decodePolyline(poly);
      if (coords.length < 2) return null;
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
      const MIN_SPAN = 0.004;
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
    },
    [],
  );

  // Sync highlighted route from ActivityDetailModal onto dedicated MapLibre layers
  useEffect(() => {
    const map = readyMap;
    if (!map || map !== mapRef.current) return;
    const src = map.getSource("highlighted-route") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    if (!highlightRoute) {
      src.setData(EMPTY_FC);
      if (map.getLayer("highlighted-route-glow")) {
        map.setLayoutProperty("highlighted-route-glow", "visibility", "none");
      }
      if (map.getLayer("highlighted-route-casing")) {
        map.setLayoutProperty("highlighted-route-casing", "visibility", "none");
      }
      if (map.getLayer("highlighted-route-core")) {
        map.setLayoutProperty("highlighted-route-core", "visibility", "none");
      }
      return;
    }

    const coords = decodePolyline(highlightRoute.poly);
    if (coords.length < 2) return;

    src.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: { type: "LineString", coordinates: coords },
        },
      ],
    });

    const color = getTeamColor(highlightRoute.team, isDark, season);
    const bounds = computeRouteBounds(highlightRoute.poly);

    if (map.getLayer("highlighted-route-glow")) {
      map.setPaintProperty("highlighted-route-glow", "line-color", color);
      map.setPaintProperty("highlighted-route-glow", "line-opacity", 0.45);
      map.setLayoutProperty("highlighted-route-glow", "visibility", "visible");
    }
    if (map.getLayer("highlighted-route-casing")) {
      map.setPaintProperty("highlighted-route-casing", "line-color", isDark ? "#0a0a0c" : "#ffffff");
      map.setPaintProperty("highlighted-route-casing", "line-opacity", 0.92);
      map.setLayoutProperty("highlighted-route-casing", "visibility", "visible");
    }
    if (map.getLayer("highlighted-route-core")) {
      map.setPaintProperty("highlighted-route-core", "line-color", color);
      map.setPaintProperty("highlighted-route-core", "line-opacity", 1);
      map.setLayoutProperty("highlighted-route-core", "visibility", "visible");
    }
    if (bounds) {
      initialFitDoneRef.current = true;
      map.stop();
      map.fitBounds(bounds, {
        padding: { top: 68, bottom: 56, left: 56, right: 56 },
        maxZoom: 15,
        duration: 600,
      });
    }
  }, [readyMap, highlightRoute, isDark, season, computeRouteBounds]);

  const allLoops = useMemo<RouteLoop[]>(() => {
    if (!dataset || effectiveMode !== "heatmap") return [];
    const filtered = dataset.activities.filter(
      (a) =>
        (filterAthlete === null || a.name === filterAthlete) &&
        (filterTeam === null || a.team === filterTeam),
    );
    return computeRouteLoops(filtered, allActivities);
  }, [dataset, effectiveMode, filterAthlete, filterTeam, allActivities]);

  const commonRoutes = useMemo<RouteLoop[]>(() => {
    if (allLoops.length === 0) return [];
    if (!viewportBbox) return allLoops.slice(0, 12);
    const [w, s, e, n] = viewportBbox;
    const inView = allLoops.filter((lp) => {
      const [[minLon, minLat], [maxLon, maxLat]] = lp.bounds;
      return maxLon >= w && minLon <= e && maxLat >= s && minLat <= n;
    });
    return (inView.length > 0 ? inView : allLoops).slice(0, 12);
  }, [allLoops, viewportBbox]);

  const selectedLoop = useMemo(
    () => (selectedLoopId ? allLoops.find((l) => l.id === selectedLoopId) ?? null : null),
    [selectedLoopId, allLoops],
  );

  // Clear selected loop when leaving Heatmap mode or clearing the highlighted route
  useEffect(() => {
    if (effectiveMode !== "heatmap") setSelectedLoopId(null);
  }, [effectiveMode]);

  const selectLoop = useCallback(
    (loop: RouteLoop) => {
      if (selectedLoopId === loop.id) {
        setSelectedLoopId(null);
        localHighlightIdRef.current = null;
        preserveViewportRef.current = false;
        onClearHighlightRoute?.();
        return;
      }
      preserveViewportRef.current = true;
      setSelectedLoopId(loop.id);
      const rep = loop.representative;
      if (rep.poly && onSelectHighlightRoute) {
        localHighlightIdRef.current = rep.id;
        onSelectHighlightRoute({
          id: rep.id,
          name: rep.name,
          team: rep.team,
          type: rep.type,
          title: rep.title ?? "",
          dateStr: rep.dateStr,
          startTs: rep.startTs ?? 0,
          distanceKm: rep.distanceKm,
          effort: rep.effort,
          bbox: rep.bbox,
          poly: rep.poly,
        });
      }
    },
    [selectedLoopId, onClearHighlightRoute, onSelectHighlightRoute],
  );

  const flyToBounds = (bounds: [[number, number], [number, number]] | null) => {
    const map = mapRef.current;
    if (!map || !bounds) return;
    preserveViewportRef.current = false;
    map.fitBounds(bounds, {
      padding: { top: 48, bottom: 44, left: 44, right: 44 },
      maxZoom: 12.8,
      duration: 800,
    });
  };

  const flyToPoint = (centroid: [number, number], zoom = 12.2) => {
    const map = mapRef.current;
    if (!map) return;
    preserveViewportRef.current = false;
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
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-4 sm:px-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-[var(--text)] sm:text-2xl">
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
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[3px] border border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)]"
        >
          <HelpCircle className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  if (loading) {
    return (
      <div className="border-b border-[var(--border)] bg-[var(--surface)] lg:border-x">
        {renderHeader("Loading GPS routes...")}
        <div className="flex min-h-[360px] items-center justify-center text-xs font-medium text-[var(--text-subtle)]">
          Loading map...
        </div>
        <MapHelpModal open={helpOpen} onClose={handleCloseHelp} season={season} />
      </div>
    );
  }

  if (error || !dataset || !state) {
    return (
      <div className="border-b border-[var(--border)] bg-[var(--surface)] lg:border-x">
        {renderHeader(
          routeScope === "all"
            ? "0 GPS routes logged yet"
            : `No ${season.year} GPS routes yet`,
        )}
        <div className="p-4 sm:p-6">
          <EmptyState
            message={
              error ??
              (routeScope === "all"
                ? "No GPS route data is available yet."
                : `No ${season.year} GPS routes logged yet. Switch to Heatmap or Fog of World to view all-time routes.`)
            }
          />
        </div>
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
  const isTerritoryMode = effectiveMode === "turf_visits" || effectiveMode === "turf_koth";
  const maxExplorerMetric = Math.max(
    ...explorers.map((e) =>
      effectiveMode === "heatmap"
        ? e.activitiesCount
        : effectiveMode === "fog"
          ? e.areaKm2
          : e.uniqueHexes,
    ),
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
    <div className="border-b border-[var(--border)] bg-[var(--surface)] lg:border-x">
      {/* Header & Controls */}
      {renderHeader(subtitle)}

      {/* Scoreboard Strip */}
      <section className="border-b border-[var(--border)]">
        {effectiveMode === "fog" ? (
          <div className="grid grid-cols-3 divide-x divide-[var(--border)] text-center">
            <div className="px-3 py-3.5">
              <div className="text-[11px] text-[var(--text-subtle)]">Area cleared</div>
              <div className="font-display mt-0.5 text-3xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                {totals.totalKm2.toFixed(1)} km²
              </div>
            </div>
            <div className="px-3 py-3.5">
              <div className="text-[11px] text-[var(--text-subtle)]">GPS routes</div>
              <div className="font-display mt-0.5 text-3xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                {state.routeCount.toLocaleString("en-US")}
              </div>
            </div>
            <div className="px-3 py-3.5">
              <div className="text-[11px] text-[var(--text-subtle)]">Top explorer</div>
              <div className="font-display mt-0.5 truncate text-3xl font-extrabold leading-none text-[var(--text)]">
                {explorers[0]?.name ?? "—"}
              </div>
            </div>
          </div>
        ) : effectiveMode === "heatmap" ? (
          <div className="grid grid-cols-2 divide-y divide-[var(--border)] text-center sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            <div className="px-3 py-3.5">
              <div className="text-[11px] text-[var(--text-subtle)]">GPS routes</div>
              <div className="font-display mt-0.5 text-3xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                {state.routeCount.toLocaleString("en-US")}
              </div>
            </div>
            <div className="px-3 py-3.5">
              <div className="text-[11px] text-[var(--text-subtle)]">Total distance</div>
              <div className="font-display mt-0.5 text-3xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                {state.totalRouteDistanceKm.toLocaleString("en-US", {
                  maximumFractionDigits: 0,
                })}{" "}
                km
              </div>
            </div>
            <div className="px-3 py-3.5">
              <div className="text-[11px] text-[var(--text-subtle)]">Athletes</div>
              <div className="font-display mt-0.5 text-3xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                {explorers.length}
              </div>
            </div>
            <div className="px-3 py-3.5">
              <div className="text-[11px] text-[var(--text-subtle)]">Most routes</div>
              <div className="font-display mt-0.5 truncate text-3xl font-extrabold leading-none text-[var(--text)]">
                {explorers[0]?.name ?? "—"}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4 px-4 py-4 sm:px-6 sm:py-5">
            {/* Monthly rounds scoreboard + pill strip */}
            {monthlySummary && (
              <div className="space-y-2.5 border-b border-[var(--border)] pb-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--text-muted)]">
                    Monthly rounds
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

                <div
                  ref={monthStripRef}
                  className="flex items-center gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedMonth("all")}
                    className={`shrink-0 rounded-[3px] border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      resolvedMonth === null
                        ? "border-[var(--text)] bg-[var(--text)] text-[var(--bg)]"
                        : "border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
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
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-[3px] border px-2 py-1 text-[11px] font-semibold transition-colors ${
                          disabled
                            ? "cursor-not-allowed border-transparent text-[var(--text-subtle)] opacity-45"
                            : active
                              ? "border-[var(--text)] bg-[var(--text)] text-[var(--bg)]"
                              : "border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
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
                  <div className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5">
                    <span className="font-display text-3xl font-extrabold leading-none tabular-nums text-[var(--text)] sm:text-4xl">
                      {teamAHexes}
                    </span>
                    <span className="hidden text-xs font-medium text-[var(--text-muted)] sm:inline">
                      {hexWord(teamAHexes)} · {teamAKm2.toFixed(1)} km²
                    </span>
                  </div>
                </div>

                <div className="text-center">
                  <div className="whitespace-nowrap text-[11px] text-[var(--text-subtle)]">
                    <span className="hidden sm:inline">{periodLabel} · </span>
                    {effectiveMode === "turf_visits" ? "Contested" : "Total"}
                  </div>
                  <div className="mt-0.5 text-sm font-bold tabular-nums text-[var(--text)]">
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
                  <div className="mt-0.5 flex flex-wrap items-baseline justify-end gap-x-1.5">
                    <span className="hidden text-xs font-medium text-[var(--text-muted)] sm:inline">
                      {hexWord(teamBHexes)} · {teamBKm2.toFixed(1)} km²
                    </span>
                    <span className="font-display text-3xl font-extrabold leading-none tabular-nums text-[var(--text)] sm:text-4xl">
                      {teamBHexes}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex h-2 w-full overflow-hidden bg-[var(--surface-subtle)]">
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
      <section className="overflow-hidden border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-2.5 sm:px-6">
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
                    flyToBounds(state.primaryBounds);
                  } else if (v === "team" && myTeam) {
                    setFilterAthlete(null);
                    setFilterTeam(myTeam);
                  } else if (v === "me" && meExplorer) {
                    setFilterTeam(null);
                    setFilterAthlete(meExplorer.name);
                    if (meExplorer.primaryBounds) flyToBounds(meExplorer.primaryBounds);
                    else flyToPoint(meExplorer.centroid, 12.1);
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
                onClick={() => {
                  setFilterAthlete(null);
                  flyToBounds(state.primaryBounds);
                }}
                className="inline-flex items-center gap-1 rounded-[3px] border border-[var(--border-strong)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text)]"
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
                  className="rounded-[3px] border border-[var(--border)] bg-[var(--bg)] py-1 pl-6 pr-2 text-[11px] font-semibold text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)] focus:outline-none"
                >
                  <option value="" disabled>
                    Jump to area
                  </option>
                  {clusters.some((c) => c.group === "local") && (
                    <optgroup label="Auckland">
                      {clusters
                        .filter((c) => c.group === "local")
                        .map((cluster) => (
                          <option key={cluster.label} value={cluster.label}>
                            {cluster.label} ({cluster.count})
                          </option>
                        ))}
                    </optgroup>
                  )}
                  {clusters.some((c) => c.group === "areas") && (
                    <optgroup
                      label={clusters.some((c) => c.group === "local") ? "More areas" : "Areas"}
                    >
                      {clusters
                        .filter((c) => c.group === "areas")
                        .map((cluster) => (
                          <option key={cluster.label} value={cluster.label}>
                            {cluster.label} ({cluster.count})
                          </option>
                        ))}
                    </optgroup>
                  )}
                </select>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                const activeExplorer = filterAthlete
                  ? explorers.find((e) => e.name === filterAthlete)
                  : undefined;
                flyToBounds(activeExplorer?.primaryBounds ?? state.primaryBounds);
              }}
              className="rounded-[3px] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)]"
            >
              Reset view
            </button>
            {effectiveMode === "fog" && (
              <button
                type="button"
                onClick={() => flyToBounds(state.allBounds)}
                className="rounded-[3px] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)]"
              >
                Fit all
              </button>
            )}
          </div>
        </div>

        <div className="relative h-[400px] w-full sm:h-[520px]">
          <div ref={mapContainerRef} className="h-full w-full" />

          {/* Floating Locate button aligned below MapLibre zoom controls (zero extra page height) */}
          <button
            type="button"
            onClick={handleLocateClick}
            disabled={locStatus === "prompting"}
            aria-label={
              locStatus === "granted" && userCoords
                ? "Center on my location"
                : "Show my location"
            }
            title={
              locStatus === "granted" && userCoords
                ? "Center on my location"
                : "Show my location"
            }
            className={`absolute right-[10px] top-[78px] z-10 flex h-[31px] w-[31px] items-center justify-center rounded-[4px] border border-[var(--border-strong)] bg-[var(--surface)] shadow-[0_2px_8px_rgba(0,0,0,0.22)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-60 ${
              locStatus === "granted" && userCoords
                ? "text-blue-600 dark:text-blue-400"
                : "text-[var(--text)]"
            }`}
          >
            {locStatus === "prompting" ? (
              <Loader2 className="h-[15px] w-[15px] animate-spin" />
            ) : (
              <Locate className="h-[15px] w-[15px]" />
            )}
          </button>

          {!locNoticeDismissed &&
            locError &&
            (locStatus === "denied" || locStatus === "unavailable" || locStatus === "error") && (
              <div className="absolute bottom-9 left-3 z-10 flex max-w-[calc(100%-1.5rem)] items-center gap-1.5 rounded-[3px] border border-[var(--border)] bg-[var(--surface)]/95 px-2.5 py-1 text-[11px] text-[var(--text-muted)] shadow-sm">
                <span className="truncate">{locError}</span>
                <button
                  type="button"
                  onClick={() => setLocNoticeDismissed(true)}
                  aria-label="Dismiss location notice"
                  className="shrink-0 rounded-[2px] p-0.5 text-[var(--text-subtle)] hover:text-[var(--text)]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}

          {/* Legend overlay */}
          {effectiveMode !== "heatmap" && (
            <div className="pointer-events-none absolute left-3 top-3 z-10 flex max-w-[calc(100%-3.75rem)] flex-wrap items-center gap-x-3 gap-y-1 rounded-[3px] border border-[var(--border)] bg-[var(--surface)]/92 px-2.5 py-1.5 text-[11px] text-[var(--text-muted)]">
              {effectiveMode === "fog" ? (
                hasRoutes ? (
                  <>
                    <span className="flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-sm border border-[var(--border-strong)] bg-transparent" />
                      Cleared
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-sm bg-zinc-900/75" />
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
                      <span className="h-2.5 w-2.5 rounded-sm bg-zinc-900/75" />
                      Unexplored
                    </span>
                  </>
                )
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
                      ? ["#3f3f46", "#52525b", "#71717a", "#a1a1aa"]
                      : ["#d4d4d8", "#a1a1aa", "#71717a", "#3f3f46"]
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
          )}
        </div>

        {/* Local Routes chip strip (Heatmap only; freezes when clicking between routes so chips don't shuffle) */}
        {effectiveMode === "heatmap" && commonRoutes.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto border-t border-[var(--border)] bg-[var(--bg)]/50 px-4 py-2 no-scrollbar sm:px-6">
            <span className="shrink-0 pr-1 text-[11px] font-semibold text-[var(--text-subtle)]">
              Nearby Routes
            </span>
            {commonRoutes.map((loop) => {
              const active = selectedLoopId === loop.id;
              return (
                <button
                  key={loop.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => selectLoop(loop)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-[3px] border px-2 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
                    active
                      ? "border-[var(--text)] bg-[var(--text)] text-[var(--bg)]"
                      : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  <span>{loop.label}</span>
                  <span
                    className={
                      active ? "opacity-75" : "text-[var(--text-subtle)]"
                    }
                  >
                    {loop.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Selected Loop Detail Card */}
        {effectiveMode === "heatmap" && selectedLoop && (
          <div className="border-t border-[var(--border)] bg-[var(--surface)]">
            <div className="flex items-start justify-between gap-2 border-b border-[var(--border)] px-4 py-2.5 sm:px-6">
              <div className="min-w-0">
                <div className="truncate text-[13.5px] font-bold tracking-tight text-[var(--text)]">
                  {selectedLoop.label}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] tabular-nums text-[var(--text-muted)]">
                  <span>{selectedLoop.neighborhood}</span>
                  <span>·</span>
                  <span>{selectedLoop.shape}</span>
                  <span>·</span>
                  <span>
                    {selectedLoop.count} {selectedLoop.count === 1 ? "time" : "times"}
                  </span>
                  <span>·</span>
                  <span>
                    {selectedLoop.uniqueAthletes}{" "}
                    {selectedLoop.uniqueAthletes === 1 ? "athlete" : "athletes"}
                  </span>
                  {selectedLoop.avgElevationM !== null && (
                    <>
                      <span>·</span>
                      <span>+{selectedLoop.avgElevationM} m avg</span>
                    </>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedLoopId(null);
                  localHighlightIdRef.current = null;
                  preserveViewportRef.current = false;
                  onClearHighlightRoute?.();
                }}
                aria-label="Close route details"
                className="shrink-0 rounded-[3px] border border-[var(--border)] bg-[var(--bg)] p-1 text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="max-h-[210px] divide-y divide-[var(--border)] overflow-y-auto">
              {selectedLoop.leaderboard.map((row) => {
                const color = getTeamColor(row.team, isDark, season);
                const isBestHighlighted = highlightRoute?.id === row.bestEntry.route.id;
                return (
                  <button
                    key={row.name}
                    type="button"
                    onClick={() => {
                      const rt = row.bestEntry.route;
                      if (rt.poly && onSelectHighlightRoute) {
                        preserveViewportRef.current = true;
                        localHighlightIdRef.current = rt.id;
                        onSelectHighlightRoute({
                          id: rt.id,
                          name: rt.name,
                          team: rt.team,
                          type: rt.type,
                          title: rt.title ?? "",
                          dateStr: rt.dateStr,
                          startTs: rt.startTs ?? 0,
                          distanceKm: rt.distanceKm,
                          effort: rt.effort,
                          bbox: rt.bbox,
                          poly: rt.poly,
                        });
                      }
                    }}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-2 text-left transition-colors sm:px-6 ${
                      isBestHighlighted
                        ? "bg-[var(--surface-subtle)]"
                        : "hover:bg-[var(--surface-hover)]"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <AthleteAvatar name={row.name} color={color} size="sm" />
                      <div className="min-w-0">
                        <div className="truncate text-[12.5px] font-semibold text-[var(--text)]">
                          {row.name}
                        </div>
                        <div className="text-[10.5px] tabular-nums text-[var(--text-subtle)]">
                          {row.count} {row.count === 1 ? "time" : "times"} · Best{" "}
                          {formatDateDisplay(row.bestDateStr)}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 text-right tabular-nums">
                      <div className="text-[12.5px] font-bold text-[var(--text)]">
                        {row.bestTimeMin > 0 ? formatDuration(row.bestTimeMin) : "—"}
                      </div>
                      {row.bestPace > 0 && (
                        <div className="text-[10.5px] text-[var(--text-subtle)]">
                          {formatPace(row.bestPace)}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Highlighted route banner docked directly below map (hidden when loop card is open) */}
        {highlightRoute && !selectedLoop && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--bg)]/60 px-4 py-2.5 text-xs sm:px-6"
            style={{ borderLeft: `3px solid ${getTeamColor(highlightRoute.team, isDark, season)}` }}
          >
            <div className="min-w-0 truncate">
              <span className="text-[var(--text-subtle)]">Showing route: </span>
              <strong className="font-semibold text-[var(--text)]">
                {highlightRoute.title || highlightRoute.type}
              </strong>
              <span className="text-[var(--text-muted)]">
                {" "}
                · {highlightRoute.name} · {highlightRoute.distanceKm.toFixed(1)} km ·{" "}
                {formatDateDisplay(highlightRoute.dateStr)}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const bounds = computeRouteBounds(highlightRoute.poly);
                  const map = mapRef.current;
                  if (map && bounds) {
                    map.stop();
                    map.fitBounds(bounds, {
                      padding: { top: 68, bottom: 56, left: 56, right: 56 },
                      maxZoom: 15,
                      duration: 600,
                    });
                  }
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-[3px] border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] font-semibold text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)]"
              >
                <LocateFixed className="h-3 w-3" />
                Zoom to route
              </button>
              {onClearHighlightRoute && (
                <button
                  type="button"
                  onClick={onClearHighlightRoute}
                  className="inline-flex shrink-0 items-center gap-1 rounded-[3px] border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] font-semibold text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)]"
                >
                  <X className="h-3 w-3" />
                  Clear
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Bottom Flush Split: Standings + Recent Activities (Recent Activities first on mobile for Heatmap & Fog) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 lg:divide-x lg:divide-[var(--border)]">
        <div
          className={`lg:order-1 lg:col-span-7 ${
            isTerritoryMode
              ? "order-1 border-b border-[var(--border)] lg:border-b-0"
              : "order-2"
          }`}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] px-4 py-3.5 sm:px-6">
            <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">Standings</h2>
            <span className="text-[11px] text-[var(--text-subtle)]">
              Click a row to filter map
            </span>
          </div>

          <div className="divide-y divide-[var(--border)]">
            {explorers.map((exp, idx) => {
              const color = getTeamColor(exp.team, isDark, season);
              const primaryValue =
                effectiveMode === "heatmap"
                  ? exp.activitiesCount
                  : effectiveMode === "fog"
                    ? exp.areaKm2
                    : exp.uniqueHexes;
              const pct = Math.max(3, (primaryValue / maxExplorerMetric) * 100);
              const active = filterAthlete === exp.name;
              return (
                <div
                  key={exp.name}
                  className={`relative flex items-center gap-2 px-4 py-2 transition-colors sm:px-6 ${
                    active ? "bg-[var(--surface-subtle)]" : "hover:bg-[var(--surface-hover)]"
                  }`}
                >
                  <span
                    className="absolute inset-y-0 left-0 w-[3px]"
                    style={{ backgroundColor: color }}
                    aria-hidden="true"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (active) {
                        setFilterAthlete(null);
                        setFilterTeam(null);
                        flyToBounds(state.primaryBounds);
                      } else {
                        setFilterTeam(null);
                        setFilterAthlete(exp.name);
                        if (exp.primaryBounds) flyToBounds(exp.primaryBounds);
                        else flyToPoint(exp.centroid, 12.1);
                      }
                    }}
                    className="grid flex-1 grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-2.5 pl-1 text-left sm:grid-cols-[26px_156px_minmax(0,1fr)_auto]"
                  >
                    <span className="text-xs font-semibold tabular-nums text-[var(--text-subtle)]">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span className="flex min-w-0 items-center gap-2">
                      <AthleteAvatar
                        name={exp.name}
                        color={getTeamColor(exp.team, isDark, season)}
                        size="sm"
                      />
                      <span className="truncate text-[13px] font-semibold text-[var(--text)]">
                        {exp.name}
                      </span>
                    </span>
                    <div className="hidden h-[2.5px] w-full bg-[var(--border)] sm:block">
                      <div
                        className="h-full"
                        style={{ width: `${pct}%`, backgroundColor: color }}
                      />
                    </div>
                    <div className="text-right tabular-nums">
                      {effectiveMode === "heatmap" ? (
                        <>
                          <div className="text-[13px] font-bold text-[var(--text)]">
                            {exp.activitiesCount} routes
                          </div>
                          <div className="text-[10.5px] text-[var(--text-subtle)]">
                            {exp.distanceKm.toFixed(0)} km
                          </div>
                        </>
                      ) : effectiveMode === "fog" ? (
                        <>
                          <div className="text-[13px] font-bold text-[var(--text)]">
                            {exp.areaKm2.toFixed(1)} km²
                          </div>
                          <div className="text-[10.5px] text-[var(--text-subtle)]">
                            {exp.distanceKm.toFixed(0)} km · {exp.activitiesCount} routes
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="text-[13px] font-bold text-[var(--text)]">
                            {exp.uniqueHexes} hexes
                          </div>
                          <div className="text-[10.5px] text-[var(--text-subtle)]">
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
                    className="rounded-[3px] p-1 text-[var(--text-subtle)] hover:bg-[var(--bg)] hover:text-[var(--text)]"
                  >
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div
          className={`lg:order-2 lg:col-span-5 ${
            isTerritoryMode
              ? "order-2"
              : "order-1 border-b border-[var(--border)] lg:border-b-0"
          }`}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] px-4 py-3.5 sm:px-5">
            <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">
              Recent Activities
            </h2>
            <span className="text-[11px] text-[var(--text-subtle)]">
              {filterAthlete
                ? `${filterAthlete} · click to highlight`
                : filterTeam
                  ? `${getTeamLabel(filterTeam, season)} · click to highlight`
                  : "Click to highlight"}
            </span>
          </div>

          <div className="max-h-[460px] divide-y divide-[var(--border)] overflow-y-auto">
            {recentEvents.map((ev) => {
              const isSelected = highlightRoute?.id === ev.id;
              const teamColor = getTeamColor(ev.team, isDark, season);
              return (
                <button
                  key={ev.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    if (isSelected && onClearHighlightRoute) {
                      localHighlightIdRef.current = null;
                      onClearHighlightRoute();
                      return;
                    }
                    const act = activitiesById.get(ev.id);
                    if (act?.poly && onSelectHighlightRoute) {
                      preserveViewportRef.current = false;
                      setSelectedLoopId(null);
                      localHighlightIdRef.current = act.id;
                      onSelectHighlightRoute({
                        id: act.id,
                        name: act.name,
                        team: act.team,
                        type: act.type,
                        title: act.title ?? "",
                        dateStr: act.dateStr,
                        startTs: act.startTs ?? 0,
                        distanceKm: act.distanceKm,
                        effort: act.effort,
                        bbox: act.bbox,
                        poly: act.poly,
                      });
                      return;
                    }
                    flyToPoint(ev.centroid, 12.6);
                  }}
                  style={isSelected ? { borderLeft: `3px solid ${teamColor}` } : undefined}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors sm:px-5 ${
                    isSelected
                      ? "bg-[var(--surface-subtle)]"
                      : "hover:bg-[var(--surface-hover)]"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <AthleteAvatar name={ev.name} color={teamColor} size="md" />
                    <div className="min-w-0">
                      <div className="truncate text-[12.5px] font-semibold text-[var(--text)]">
                        {ev.name} · {ev.title || ev.type}
                      </div>
                      <div className="text-[11px] tabular-nums text-[var(--text-subtle)]">
                        {formatDateDisplay(ev.dateStr)} · {ev.distanceKm.toFixed(1)} km ·{" "}
                        {formatEffort(ev.effort)} eff
                      </div>
                    </div>
                  </div>
                  {isTerritoryMode && (
                    <div className="shrink-0 text-right text-[11px] tabular-nums">
                      <div className="font-bold text-[var(--text)]">+{ev.newHexes} new</div>
                      {ev.flippedHexes > 0 && (
                        <div className="text-[var(--text-muted)]">{ev.flippedHexes} flipped</div>
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <MapHelpModal open={helpOpen} onClose={handleCloseHelp} season={season} />
    </div>
  );
}
