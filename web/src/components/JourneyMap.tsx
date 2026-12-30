import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { AUCKLAND_COORDS } from "../lib/constants";
import type { JourneyMilestones } from "../lib/metrics";

interface JourneyMapProps {
  milestones: JourneyMilestones;
  isDark: boolean;
  focusTarget?: { lon: number; lat: number; name: string } | null;
  onResetFocus?: () => void;
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** Generate smooth great-circle coordinates [lon, lat] between two points. */
function buildGreatCircle(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
  segments = 64,
): [number, number][] {
  const lat1 = toRad(from.lat);
  const lon1 = toRad(from.lon);
  const lat2 = toRad(to.lat);
  const lon2 = toRad(to.lon);

  const sinDLat = Math.sin((lat2 - lat1) / 2);
  const sinDLon = Math.sin((lon2 - lon1) / 2);
  const a = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  const d = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));

  if (d < 1e-6) {
    return [
      [from.lon, from.lat],
      [to.lon, to.lat],
    ];
  }

  const sinD = Math.sin(d);
  const pts: [number, number][] = [];
  for (let i = 0; i <= segments; i++) {
    const f = i / segments;
    const A = Math.sin((1 - f) * d) / sinD;
    const B = Math.sin(f * d) / sinD;
    const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2);
    const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2);
    const z = A * Math.sin(lat1) + B * Math.sin(lat2);
    pts.push([toDeg(Math.atan2(y, x)), toDeg(Math.atan2(z, Math.sqrt(x * x + y * y)))]);
  }
  return pts;
}

export function JourneyMap({
  milestones,
  isDark,
  focusTarget = null,
  onResetFocus,
}: JourneyMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const hasFocusedRef = useRef(false);
  const [tilted, setTilted] = useState(true);

  const { reached, current, nextStop, waypoints, totalKm } = milestones;

  const styleUrl = isDark
    ? "https://tiles.openfreemap.org/styles/dark"
    : "https://tiles.openfreemap.org/styles/positron";

  const bounds = useMemo(() => {
    const lons = [AUCKLAND_COORDS.lon, current.lon];
    const lats = [AUCKLAND_COORDS.lat, current.lat];
    if (nextStop) {
      lons.push(nextStop.lon);
      lats.push(nextStop.lat);
    }
    return [
      [Math.min(...lons), Math.min(...lats)],
      [Math.max(...lons), Math.max(...lats)],
    ] as [[number, number], [number, number]];
  }, [current, nextStop]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const map = new maplibregl.Map({
      container: el,
      style: styleUrl,
      center: [(AUCKLAND_COORDS.lon + current.lon) / 2, (AUCKLAND_COORDS.lat + current.lat) / 2],
      zoom: 2.2,
      pitch: tilted ? 30 : 0,
      bearing: tilted ? -6 : 0,
      attributionControl: { compact: true },
    });

    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    const ro = new ResizeObserver(() => {
      map.resize();
    });
    ro.observe(el);

    map.on("load", () => {
      const accent = isDark ? "#38bdf8" : "#0284c7";
      const mutedLine = isDark ? "#64748b" : "#94a3b8";
      const dotStroke = isDark ? "#0f172a" : "#ffffff";

      if (reached) {
        map.addSource("arc-reached", {
          type: "geojson",
          data: {
            type: "Feature",
            properties: {},
            geometry: {
              type: "LineString",
              coordinates: buildGreatCircle(AUCKLAND_COORDS, current, 72),
            },
          },
        });
        map.addLayer({
          id: "arc-reached-glow",
          type: "line",
          source: "arc-reached",
          paint: {
            "line-color": accent,
            "line-width": 7,
            "line-opacity": isDark ? 0.18 : 0.12,
          },
        });
        map.addLayer({
          id: "arc-reached-line",
          type: "line",
          source: "arc-reached",
          paint: {
            "line-color": accent,
            "line-width": 2.6,
            "line-opacity": 0.95,
          },
        });
      }

      if (nextStop) {
        map.addSource("arc-next", {
          type: "geojson",
          data: {
            type: "Feature",
            properties: {},
            geometry: {
              type: "LineString",
              coordinates: buildGreatCircle(reached ? current : AUCKLAND_COORDS, nextStop, 40),
            },
          },
        });
        map.addLayer({
          id: "arc-next-line",
          type: "line",
          source: "arc-next",
          paint: {
            "line-color": mutedLine,
            "line-width": 1.6,
            "line-dasharray": [3, 3],
            "line-opacity": 0.75,
          },
        });
      }

      const waypointFeatures = waypoints.map((wp) => ({
        type: "Feature" as const,
        properties: {
          title: wp.name,
          subtitle: `${wp.km.toLocaleString()} km (surpassed)`,
        },
        geometry: {
          type: "Point" as const,
          coordinates: [wp.lon, wp.lat],
        },
      }));

      const primaryFeatures = [
        {
          type: "Feature" as const,
          properties: {
            title: "Auckland",
            subtitle: "Start (0 km)",
            role: "start",
          },
          geometry: {
            type: "Point" as const,
            coordinates: [AUCKLAND_COORDS.lon, AUCKLAND_COORDS.lat],
          },
        },
        {
          type: "Feature" as const,
          properties: {
            title: `${current.name}`,
            subtitle: `${current.km.toLocaleString()} km (${reached ? "reached" : "ahead"})`,
            role: "current",
          },
          geometry: {
            type: "Point" as const,
            coordinates: [current.lon, current.lat],
          },
        },
      ];

      if (nextStop) {
        primaryFeatures.push({
          type: "Feature" as const,
          properties: {
            title: `Next: ${nextStop.name}`,
            subtitle: `${Math.max(0, Math.round(nextStop.km - totalKm)).toLocaleString()} km to go`,
            role: "next",
          },
          geometry: {
            type: "Point" as const,
            coordinates: [nextStop.lon, nextStop.lat],
          },
        });
      }

      map.addSource("waypoints", {
        type: "geojson",
        data: { type: "FeatureCollection", features: waypointFeatures },
      });
      map.addLayer({
        id: "waypoint-dots",
        type: "circle",
        source: "waypoints",
        paint: {
          "circle-radius": 4.2,
          "circle-color": accent,
          "circle-opacity": 0.65,
          "circle-stroke-color": dotStroke,
          "circle-stroke-width": 1.2,
        },
      });

      map.addSource("primary-stops", {
        type: "geojson",
        data: { type: "FeatureCollection", features: primaryFeatures },
      });
      map.addLayer({
        id: "primary-dots",
        type: "circle",
        source: "primary-stops",
        paint: {
          "circle-radius": ["match", ["get", "role"], "next", 5, 6.5],
          "circle-color": [
            "match",
            ["get", "role"],
            "start",
            accent,
            "current",
            isDark ? "#f8fafc" : "#0f172a",
            mutedLine,
          ],
          "circle-stroke-color": dotStroke,
          "circle-stroke-width": 2,
        },
      });

      const popup = new maplibregl.Popup({
        closeButton: false,
        closeOnClick: false,
        offset: 12,
      });

      const bindHover = (layerId: string) => {
        map.on("mouseenter", layerId, (e) => {
          map.getCanvas().style.cursor = "pointer";
          const feature = e.features?.[0];
          if (!feature || feature.geometry.type !== "Point") return;
          const coords = feature.geometry.coordinates as [number, number];
          const props = feature.properties as { title?: string; subtitle?: string };
          const container = document.createElement("div");
          const titleEl = document.createElement("div");
          titleEl.style.fontWeight = "600";
          titleEl.textContent = props.title ?? "";
          const subEl = document.createElement("div");
          subEl.style.opacity = "0.75";
          subEl.textContent = props.subtitle ?? "";
          container.appendChild(titleEl);
          container.appendChild(subEl);
          popup.setLngLat(coords).setDOMContent(container).addTo(map);
        });
        map.on("mouseleave", layerId, () => {
          map.getCanvas().style.cursor = "";
          popup.remove();
        });
      };

      bindHover("waypoint-dots");
      bindHover("primary-dots");

      map.fitBounds(bounds, {
        padding: { top: 64, bottom: 48, left: 64, right: 64 },
        maxZoom: 5,
        duration: 0,
      });
    });

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, [styleUrl, isDark, bounds, current, nextStop, reached, waypoints, totalKm]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({
      pitch: tilted ? 30 : 0,
      bearing: tilted ? -6 : 0,
      duration: 450,
    });
  }, [tilted]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (focusTarget) {
      hasFocusedRef.current = true;
      map.flyTo({
        center: [focusTarget.lon, focusTarget.lat],
        zoom: 4.3,
        pitch: tilted ? 36 : 0,
        duration: 900,
      });
    } else if (hasFocusedRef.current) {
      hasFocusedRef.current = false;
      map.fitBounds(bounds, {
        padding: { top: 64, bottom: 48, left: 64, right: 64 },
        maxZoom: 5,
        duration: 750,
      });
    }
  }, [focusTarget, bounds, tilted]);

  const toGo = nextStop ? Math.max(0, nextStop.km - totalKm) : 0;

  return (
    <div className="relative overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-subtle)]">
            Distance Covered
          </div>
          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-sm">
            <span className="font-semibold tabular-nums text-[var(--text)]">
              {totalKm.toLocaleString("en-US", { maximumFractionDigits: 0 })} km
            </span>
            <span className="text-[var(--text-muted)]">
              {reached ? `Auckland to ${current.name}` : `En route to ${current.name}`}
              {nextStop ? ` · ${toGo.toLocaleString("en-US", { maximumFractionDigits: 0 })} km to ${nextStop.name}` : ""}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {focusTarget && onResetFocus && (
            <button
              type="button"
              onClick={onResetFocus}
              className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--border-strong)]"
            >
              Reset view
            </button>
          )}
          <button
            type="button"
            onClick={() => setTilted((v) => !v)}
            className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)]"
          >
            {tilted ? "Flat view" : "Tilt 3D"}
          </button>
        </div>
      </div>
      <div className="relative h-[340px] w-full">
        <div ref={containerRef} className="h-full w-full" />
        <div className="pointer-events-none absolute top-3 left-3 flex flex-wrap items-center gap-3 rounded-md border border-[var(--border)] bg-[var(--surface)]/92 px-2.5 py-1.5 text-[11px] text-[var(--text-muted)]">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[var(--accent-sky)]" />
            Auckland
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[var(--text)]" />
            {current.name}
          </span>
          {nextStop && (
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-slate-400" />
              Next: {nextStop.name}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
