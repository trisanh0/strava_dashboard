import { useEffect, useMemo, useRef, useState } from "react";
import { decodePolyline } from "../lib/polyline";

interface RouteMiniMapProps {
  poly: string;
  color: string;
  isDark: boolean;
  height?: number;
  className?: string;
}

const PAD_X = 22;
const PAD_Y = 18;
const TILE_SIZE = 256;
const MIN_ZOOM = 8;
const MAX_ZOOM = 16;

function clampLat(lat: number): number {
  return Math.max(-85.0511, Math.min(85.0511, lat));
}

function lonLatToWorldPx(lon: number, lat: number, zoom: number): [number, number] {
  const worldSize = TILE_SIZE * Math.pow(2, zoom);
  const x = ((lon + 180) / 360) * worldSize;
  const sinLat = Math.sin((clampLat(lat) * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * worldSize;
  return [x, y];
}

export function RouteMiniMap({
  poly,
  color,
  isDark,
  height = 128,
  className = "",
}: RouteMiniMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [boxWidth, setBoxWidth] = useState(420);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.round(el.clientWidth);
      if (w > 40) setBoxWidth(w);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const mapData = useMemo(() => {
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

    // Pick highest integer zoom where route bbox fits inside actual rendered viewport
    let zoom = MIN_ZOOM;
    const availW = Math.max(40, boxWidth - PAD_X * 2);
    const availH = Math.max(40, height - PAD_Y * 2);
    for (let z = MAX_ZOOM; z >= MIN_ZOOM; z--) {
      const [x1, y1] = lonLatToWorldPx(minLon, maxLat, z);
      const [x2, y2] = lonLatToWorldPx(maxLon, minLat, z);
      if (Math.abs(x2 - x1) <= availW && Math.abs(y2 - y1) <= availH) {
        zoom = z;
        break;
      }
    }

    const [bx1, by1] = lonLatToWorldPx(minLon, maxLat, zoom);
    const [bx2, by2] = lonLatToWorldPx(maxLon, minLat, zoom);
    const centerX = (bx1 + bx2) / 2;
    const centerY = (by1 + by2) / 2;
    const originX = centerX - boxWidth / 2;
    const originY = centerY - height / 2;

    const maxTileIdx = Math.pow(2, zoom);
    const txStart = Math.floor(originX / TILE_SIZE);
    const txEnd = Math.floor((originX + boxWidth) / TILE_SIZE);
    const tyStart = Math.floor(originY / TILE_SIZE);
    const tyEnd = Math.floor((originY + height) / TILE_SIZE);

    // Keyless Esri Canvas basemap tiles ({z}/{y}/{x} order)
    const service = isDark ? "Canvas/World_Dark_Gray_Base" : "Canvas/World_Light_Gray_Base";
    const tiles: Array<{ key: string; url: string; x: number; y: number }> = [];
    for (let tx = txStart; tx <= txEnd; tx++) {
      const wrappedTx = ((tx % maxTileIdx) + maxTileIdx) % maxTileIdx;
      for (let ty = tyStart; ty <= tyEnd; ty++) {
        if (ty < 0 || ty >= maxTileIdx) continue;
        tiles.push({
          key: `${service}-${zoom}-${tx}-${ty}`,
          url: `https://services.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/tile/${zoom}/${ty}/${wrappedTx}`,
          x: tx * TILE_SIZE - originX,
          y: ty * TILE_SIZE - originY,
        });
      }
    }

    const pts = coords.map(([lon, lat]) => {
      const [wx, wy] = lonLatToWorldPx(lon, lat, zoom);
      return [wx - originX, wy - originY] as [number, number];
    });

    const d = pts
      .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
      .join(" ");

    return {
      d,
      tiles,
      start: pts[0],
      end: pts[pts.length - 1],
    };
  }, [poly, isDark, boxWidth, height]);

  if (!mapData) return null;

  const gridLine = isDark ? "rgba(255,255,255,0.045)" : "rgba(9,9,11,0.055)";
  const ringFill = isDark ? "#121215" : "#ffffff";

  return (
    <div
      ref={containerRef}
      className={`relative overflow-hidden rounded-[2px] border border-[var(--border)] bg-[var(--surface-subtle)] ${className}`}
      style={{
        height,
        backgroundImage: `linear-gradient(to right, ${gridLine} 1px, transparent 1px), linear-gradient(to bottom, ${gridLine} 1px, transparent 1px)`,
        backgroundSize: "24px 24px",
      }}
    >
      <svg
        viewBox={`0 0 ${boxWidth} ${height}`}
        className="block h-full w-full"
        aria-hidden="true"
      >
        {/* Keyless Esri minimalist street tiles */}
        {mapData.tiles.map((t) => (
          <image
            key={t.key}
            href={t.url}
            x={t.x}
            y={t.y}
            width={TILE_SIZE}
            height={TILE_SIZE}
            preserveAspectRatio="none"
          />
        ))}

        {/* Soft route glow */}
        <path
          d={mapData.d}
          fill="none"
          stroke={color}
          strokeOpacity={0.28}
          strokeWidth={6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Crisp route trace */}
        <path
          d={mapData.d}
          fill="none"
          stroke={color}
          strokeWidth={2.4}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Start dot (emerald) */}
        <circle cx={mapData.start[0]} cy={mapData.start[1]} r={4.2} fill={ringFill} />
        <circle cx={mapData.start[0]} cy={mapData.start[1]} r={2.8} fill="#10b981" />

        {/* End dot (team color) */}
        <circle cx={mapData.end[0]} cy={mapData.end[1]} r={4.2} fill={ringFill} />
        <circle cx={mapData.end[0]} cy={mapData.end[1]} r={2.8} fill={color} />
      </svg>

      <span className="pointer-events-none absolute bottom-1 right-1.5 rounded bg-[var(--surface)]/75 px-1 text-[8.5px] leading-tight text-[var(--text-subtle)] opacity-75">
        Tiles © Esri
      </span>
    </div>
  );
}
