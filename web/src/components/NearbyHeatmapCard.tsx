import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Locate, Loader2, X } from "lucide-react";
import {
  DEFAULT_MAP_CENTER,
  TILE_SIZE,
  approxDistKm,
  lonLatToWorldPx,
  worldPxToLonLat,
} from "../lib/geo";
import { colorizeDensityCanvas, heatmapRouteAlpha } from "../lib/heatmap";
import { type LightRouteActivity, decodePolyline } from "../lib/polyline";
import { useUserLocation } from "../lib/useUserLocation";

interface NearbyHeatmapCardProps {
  me: string;
  routes: LightRouteActivity[] | null;
  isDark: boolean;
  onOpenMap: (target: { center: [number, number]; zoom: number }) => void;
}

function getRouteBbox(route: LightRouteActivity): [number, number, number, number] | null {
  if (route.bbox && route.bbox.length === 4) return route.bbox;
  const coords = decodePolyline(route.poly);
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
  return [minLon, minLat, maxLon, maxLat];
}

function computeFallbackCenter(routes: LightRouteActivity[] | null, me: string): [number, number] {
  if (!routes || routes.length === 0) return DEFAULT_MAP_CENTER;
  const mine = routes.filter((r) => r.name === me);
  const sample = mine.length > 0 ? mine : routes;

  // Group into ~20 km grid cells and pick the densest cell's actual route centroid
  // so multi-continent travellers default to their true home area (never open ocean or a short trip).
  const cells = new Map<string, { count: number; latestKey: string; center: [number, number] }>();
  let best: { count: number; latestKey: string; center: [number, number] } | null = null;
  for (const r of sample) {
    const bb = getRouteBbox(r);
    if (!bb) continue;
    const lon = (bb[0] + bb[2]) / 2;
    const lat = (bb[1] + bb[3]) / 2;
    const key = `${Math.round(lon * 5)}:${Math.round(lat * 5)}`;
    const sortKey = `${r.dateStr}|${String(r.startTs).padStart(12, "0")}`;
    let entry = cells.get(key);
    if (!entry) {
      entry = { count: 0, latestKey: sortKey, center: [lon, lat] };
      cells.set(key, entry);
    }
    entry.count += 1;
    if (sortKey > entry.latestKey) {
      entry.latestKey = sortKey;
      entry.center = [lon, lat];
    }
    if (!best || entry.count > best.count || (entry.count === best.count && entry.latestKey > best.latestKey)) {
      best = entry;
    }
  }
  return best ? best.center : DEFAULT_MAP_CENTER;
}

export function NearbyHeatmapCard({
  me,
  routes,
  isDark,
  onOpenMap,
}: NearbyHeatmapCardProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const heatCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const decodedCacheRef = useRef<Map<string, [number, number][]>>(new Map());
  const [boxSize, setBoxSize] = useState({ width: 420, height: 156 });

  const { coords: userCoords, status, error, locate, clear } = useUserLocation();

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const width = Math.round(el.clientWidth);
      const height = Math.round(el.clientHeight);
      if (width > 40 && height > 40) {
        setBoxSize((prev) =>
          prev.width === width && prev.height === height ? prev : { width, height },
        );
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fallbackCenter = useMemo(() => computeFallbackCenter(routes, me), [routes, me]);
  const usingUserLocation = status === "granted" && userCoords !== null;
  const center: [number, number] = usingUserLocation ? userCoords : fallbackCenter;
  const zoom = usingUserLocation ? 13 : 12;

  const viewport = useMemo(() => {
    const { width, height } = boxSize;
    const [cx, cy] = lonLatToWorldPx(center[0], center[1], zoom);
    const originX = cx - width / 2;
    const originY = cy - height / 2;

    const [west, north] = worldPxToLonLat(originX, originY, zoom);
    const [east, south] = worldPxToLonLat(originX + width, originY + height, zoom);

    const maxTileIdx = Math.pow(2, zoom);
    const txStart = Math.floor(originX / TILE_SIZE);
    const txEnd = Math.floor((originX + width) / TILE_SIZE);
    const tyStart = Math.floor(originY / TILE_SIZE);
    const tyEnd = Math.floor((originY + height) / TILE_SIZE);

    const service = isDark ? "Canvas/World_Dark_Gray_Base" : "Canvas/World_Light_Gray_Base";
    const tiles: Array<{ key: string; url: string; x: number; y: number }> = [];
    for (let tx = txStart; tx <= txEnd; tx++) {
      const wrappedTx = ((tx % maxTileIdx) + maxTileIdx) % maxTileIdx;
      for (let ty = tyStart; ty <= tyEnd; ty++) {
        if (ty < 0 || ty >= maxTileIdx) continue;
        tiles.push({
          key: `${service}-${zoom}-${tx}-${ty}`,
          url: `https://services.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/tile/${zoom}/${ty}/${wrappedTx}`,
          x: Math.round(tx * TILE_SIZE - originX),
          y: Math.round(ty * TILE_SIZE - originY),
        });
      }
    }

    return { originX, originY, west, south, east, north, tiles };
  }, [boxSize, center, zoom, isDark]);

  // Filter strictly by bbox overlap before decoding any polyline
  const visibleRoutes = useMemo(() => {
    if (!routes || routes.length === 0) return [];
    const pad = 0.01;
    const vMinLon = viewport.west - pad;
    const vMaxLon = viewport.east + pad;
    const vMinLat = viewport.south - pad;
    const vMaxLat = viewport.north + pad;

    const hits: LightRouteActivity[] = [];
    for (const r of routes) {
      const bb = getRouteBbox(r);
      if (!bb) continue;
      if (bb[2] < vMinLon || bb[0] > vMaxLon || bb[3] < vMinLat || bb[1] > vMaxLat) {
        continue;
      }
      hits.push(r);
    }
    return hits;
  }, [routes, viewport.west, viewport.east, viewport.south, viewport.north]);

  const nearby15KmCount = useMemo(() => {
    if (!usingUserLocation || !routes || visibleRoutes.length > 0) return visibleRoutes.length;
    let count = 0;
    for (const r of routes) {
      const bb = getRouteBbox(r);
      if (!bb) continue;
      const cLon = (bb[0] + bb[2]) / 2;
      const cLat = (bb[1] + bb[3]) / 2;
      if (approxDistKm(center[1], center[0], cLat, cLon) <= 15) count += 1;
    }
    return count;
  }, [usingUserLocation, routes, visibleRoutes.length, center]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height } = boxSize;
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

    if (visibleRoutes.length > 0) {
      let heatCanvas = heatCanvasRef.current;
      if (!heatCanvas) {
        heatCanvas = document.createElement("canvas");
        heatCanvasRef.current = heatCanvas;
      }
      if (heatCanvas.width !== width || heatCanvas.height !== height) {
        heatCanvas.width = width;
        heatCanvas.height = height;
      }
      const hctx = heatCanvas.getContext("2d", { willReadFrequently: true });
      if (hctx) {
        hctx.clearRect(0, 0, width, height);
        hctx.lineCap = "round";
        hctx.lineJoin = "round";

        const cache = decodedCacheRef.current;
        const coreAlpha = heatmapRouteAlpha(visibleRoutes.length);
        const glowAlpha = coreAlpha * 0.42;
        const glowStyle = `rgba(0,0,0,${glowAlpha.toFixed(4)})`;
        const coreStyle = `rgba(0,0,0,${coreAlpha.toFixed(4)})`;

        // Draw each route separately so overlapping corridors accumulate alpha density
        for (const r of visibleRoutes) {
          const cacheKey = r.id || r.poly.slice(0, 24);
          let coords = cache.get(cacheKey);
          if (!coords) {
            coords = decodePolyline(r.poly);
            cache.set(cacheKey, coords);
          }
          if (coords.length < 2) continue;

          hctx.beginPath();
          let lastX = -1e9;
          let lastY = -1e9;
          for (let i = 0; i < coords.length; i++) {
            const [wx, wy] = lonLatToWorldPx(coords[i][0], coords[i][1], zoom);
            const x = wx - viewport.originX;
            const y = wy - viewport.originY;
            if (i === 0) {
              hctx.moveTo(x, y);
              lastX = x;
              lastY = y;
            } else {
              const dx = x - lastX;
              const dy = y - lastY;
              if (i === coords.length - 1 || dx * dx + dy * dy >= 1.5) {
                hctx.lineTo(x, y);
                lastX = x;
                lastY = y;
              }
            }
          }

          hctx.strokeStyle = glowStyle;
          hctx.lineWidth = 4.6;
          hctx.stroke();

          hctx.strokeStyle = coreStyle;
          hctx.lineWidth = 1.8;
          hctx.stroke();
        }

        colorizeDensityCanvas(hctx, width, height, isDark);
        ctx.drawImage(heatCanvas, 0, 0, width, height);
      }
    }

    if (usingUserLocation) {
      const ux = width / 2;
      const uy = height / 2;
      ctx.beginPath();
      ctx.arc(ux, uy, 13, 0, Math.PI * 2);
      ctx.fillStyle = isDark ? "rgba(59, 130, 246, 0.24)" : "rgba(37, 99, 235, 0.2)";
      ctx.fill();

      ctx.beginPath();
      ctx.arc(ux, uy, 6, 0, Math.PI * 2);
      ctx.fillStyle = isDark ? "#3b82f6" : "#2563eb";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
    }
  }, [boxSize, visibleRoutes, zoom, viewport.originX, viewport.originY, isDark, usingUserLocation]);

  const gridLine = isDark ? "rgba(255,255,255,0.045)" : "rgba(9,9,11,0.055)";
  const countLabel = !routes
    ? "Loading..."
    : status === "prompting"
      ? "Locating..."
      : visibleRoutes.length > 0
        ? `${visibleRoutes.length.toLocaleString("en-US")} nearby`
        : usingUserLocation && nearby15KmCount > 0
          ? `${nearby15KmCount} within 15 km`
          : "0 in view";

  const showErrorPill =
    !usingUserLocation &&
    error !== null &&
    (status === "denied" || status === "error" || status === "unavailable");

  return (
    <section className="border-t border-[var(--border)] px-4 py-3.5 sm:px-6 sm:py-4">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">Nearby</h2>
          <span className="truncate text-[11px] tabular-nums text-[var(--text-subtle)]">
            {countLabel}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {usingUserLocation ? (
            <button
              type="button"
              onClick={clear}
              className="inline-flex h-7 items-center gap-1 rounded-[3px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[11px] font-semibold text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)]"
              title="Stop centering on my location"
            >
              <X className="h-3 w-3" />
              <span className="hidden sm:inline">Clear location</span>
              <span className="sm:hidden">Clear</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={locate}
              disabled={status === "prompting"}
              className="inline-flex h-7 items-center gap-1 rounded-[3px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[11px] font-semibold text-[var(--text)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-subtle)] disabled:opacity-60"
            >
              {status === "prompting" ? (
                <Loader2 className="h-3 w-3 animate-spin text-[var(--text-muted)]" />
              ) : (
                <Locate className="h-3 w-3 text-[var(--text-muted)]" />
              )}
              <span>Locate</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onOpenMap({ center, zoom })}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
          >
            Map
            <ArrowRight className="h-3 w-3" />
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        role="button"
        tabIndex={0}
        onClick={() => onOpenMap({ center, zoom })}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpenMap({ center, zoom });
          }
        }}
        aria-label="Open nearby heatmap on Map"
        className="group relative h-[144px] w-full cursor-pointer overflow-hidden rounded-[2px] border border-[var(--border)] bg-[var(--surface-subtle)] transition-colors hover:border-[var(--border-strong)] sm:h-[168px]"
        style={{
          backgroundImage: `linear-gradient(to right, ${gridLine} 1px, transparent 1px), linear-gradient(to bottom, ${gridLine} 1px, transparent 1px)`,
          backgroundSize: "24px 24px",
        }}
      >
        {/* Raster basemap tiles */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          {viewport.tiles.map((t) => (
            <img
              key={t.key}
              src={t.url}
              alt=""
              width={TILE_SIZE}
              height={TILE_SIZE}
              draggable={false}
              onError={(e) => {
                e.currentTarget.style.visibility = "hidden";
              }}
              className="absolute max-w-none select-none"
              style={{ left: t.x, top: t.y, width: TILE_SIZE, height: TILE_SIZE }}
            />
          ))}
        </div>

        {/* Route heatmap + user dot canvas */}
        <canvas
          ref={canvasRef}
          className="pointer-events-none absolute inset-0 h-full w-full"
          aria-hidden="true"
        />

        {usingUserLocation && visibleRoutes.length === 0 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center px-3">
            <span className="rounded-[3px] border border-[var(--border)] bg-[var(--surface)]/92 px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
              No club routes in this area
            </span>
          </div>
        )}

        {showErrorPill && (
          <div className="pointer-events-none absolute bottom-1.5 left-2 max-w-[calc(100%-5rem)]">
            <span className="block truncate rounded-[3px] border border-[var(--border)] bg-[var(--surface)]/92 px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
              {error}
            </span>
          </div>
        )}

        <span className="pointer-events-none absolute bottom-1 right-1.5 rounded bg-[var(--surface)]/75 px-1 text-[8.5px] leading-tight text-[var(--text-subtle)] opacity-75">
          Tiles © Esri
        </span>
      </div>
    </section>
  );
}
