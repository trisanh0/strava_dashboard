import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { ArrowUpRight, Layers, LocateFixed, X } from "lucide-react";
import { Card, EmptyState, SegmentedControl } from "../components/ui";
import { getTeamColor } from "../lib/constants";
import { formatDateDisplay, formatEffort } from "../lib/metrics";
import {
  type TerritoryDataset,
  type TerritoryMode,
  type TerritoryResolution,
  computeTerritoryState,
  loadTerritorySample,
} from "../lib/territory";

interface TerritoryViewProps {
  isDark: boolean;
  onOpenAthlete: (athlete: string) => void;
}

const EMPTY_FC: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const hexWord = (n: number) => (n === 1 ? "hex" : "hexes");

export function TerritoryView({ isDark, onOpenAthlete }: TerritoryViewProps) {
  const [dataset, setDataset] = useState<TerritoryDataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [mode, setMode] = useState<TerritoryMode>("turf_visits");
  const [resolution, setResolution] = useState<TerritoryResolution>(9);
  const [filterAthlete, setFilterAthlete] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const initialFitDoneRef = useRef(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadTerritorySample()
      .then((data) => {
        if (!active) return;
        setDataset(data);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load territory sample.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const state = useMemo(
    () => (dataset ? computeTerritoryState(dataset, resolution, mode, filterAthlete) : null),
    [dataset, resolution, mode, filterAthlete],
  );

  const srikarColor = getTeamColor("Srikar", isDark);
  const raviColor = getTeamColor("Ravi", isDark);
  const contestedColor = isDark ? "#64748b" : "#475569";
  const fogEdgeColor = isDark ? "#38bdf8" : "#0284c7";
  const hoverStroke = isDark ? "#f8fafc" : "#0f172a";

  const styleUrl = isDark
    ? "https://tiles.openfreemap.org/styles/dark"
    : "https://tiles.openfreemap.org/styles/positron";

  // Initialize MapLibre instance (re-created only on theme switch)
  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || !dataset) return;

    setMapReady(false);
    const map = new maplibregl.Map({
      container: el,
      style: styleUrl,
      center: [174.7633, -36.8485],
      zoom: 10.6,
      pitch: 0,
      bearing: 0,
      attributionControl: { compact: true },
    });

    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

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
      map.addSource("territory-hexes", {
        type: "geojson",
        data: EMPTY_FC,
      });
      map.addSource("territory-fog", {
        type: "geojson",
        data: EMPTY_FC,
      });

      const srikarRamp = isDark
        ? ["#9a3412", "#c2410c", "#ea580c", "#fb923c"]
        : ["#fdba74", "#f97316", "#ea580c", "#9a3412"];
      const raviRamp = isDark
        ? ["#1e3a8a", "#1d4ed8", "#3b82f6", "#60a5fa"]
        : ["#93c5fd", "#3b82f6", "#2563eb", "#1e3a8a"];
      const contestedRamp = isDark
        ? ["#334155", "#475569", "#64748b", "#94a3b8"]
        : ["#cbd5e1", "#94a3b8", "#64748b", "#334155"];

      const ownerColorExpr: maplibregl.ExpressionSpecification = [
        "match",
        ["get", "owner"],
        "Srikar",
        ["match", ["get", "visitTier"], 0, srikarRamp[0], 1, srikarRamp[1], 2, srikarRamp[2], srikarRamp[3]],
        "Ravi",
        ["match", ["get", "visitTier"], 0, raviRamp[0], 1, raviRamp[1], 2, raviRamp[2], raviRamp[3]],
        "Contested",
        ["match", ["get", "visitTier"], 0, contestedRamp[0], 1, contestedRamp[1], 2, contestedRamp[2], contestedRamp[3]],
        fogEdgeColor,
      ];

      // 2D fill layer shaded by visit density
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

      // Invisible hit target layer for reliable hover popups in every mode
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
              : `Team ${p.owner}`;
        box.appendChild(title);

        const visits = document.createElement("div");
        visits.style.opacity = "0.85";
        visits.style.marginTop = "2px";
        visits.textContent = `Srikar ${p.srikarVisits} · Ravi ${p.raviVisits} (${p.totalVisits} total)`;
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

      setMapReady(true);
    });

    return () => {
      popup.remove();
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleUrl, isDark, Boolean(dataset)]);

  // Update GeoJSON sources and layer visibility whenever data/mode/3D changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !state) return;

    const hexSrc = map.getSource("territory-hexes") as maplibregl.GeoJSONSource | undefined;
    const fogSrc = map.getSource("territory-fog") as maplibregl.GeoJSONSource | undefined;
    hexSrc?.setData(state.hexGeoJson);
    fogSrc?.setData(state.fogMaskGeoJson ?? EMPTY_FC);

    const isFog = mode === "fog";

    map.setLayoutProperty("hex-fill", "visibility", !isFog ? "visible" : "none");
    map.setLayoutProperty("hex-outline", "visibility", !isFog ? "visible" : "none");
    map.setLayoutProperty("fog-mask", "visibility", isFog ? "visible" : "none");
    map.setLayoutProperty("fog-cleared-fill", "visibility", isFog ? "visible" : "none");
    map.setLayoutProperty("fog-edge-line", "visibility", isFog ? "visible" : "none");

    if (!initialFitDoneRef.current && state.primaryBounds) {
      initialFitDoneRef.current = true;
      map.fitBounds(state.primaryBounds, {
        padding: { top: 48, bottom: 44, left: 44, right: 44 },
        maxZoom: 12.8,
        duration: 0,
      });
    }
  }, [mapReady, state, mode]);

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

  if (loading) {
    return (
      <div className="flex min-h-[360px] items-center justify-center font-mono-num text-xs uppercase tracking-wider text-[var(--text-subtle)]">
        Loading territory hex grid...
      </div>
    );
  }

  if (error || !dataset || !state) {
    return <EmptyState message={error ?? "Territory map data is not published yet."} />;
  }

  const { totals, explorers, recentEvents } = state;
  const totalControlled = totals.srikarHexes + totals.raviHexes + totals.contestedHexes || 1;
  const sPct = (totals.srikarHexes / totalControlled) * 100;
  const cPct = (totals.contestedHexes / totalControlled) * 100;
  const rPct = (totals.raviHexes / totalControlled) * 100;
  const maxExplorerHexes = Math.max(...explorers.map((e) => e.uniqueHexes), 1);

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-[var(--text)] sm:text-2xl">
              Territory
            </h1>
            <span className="font-mono-num rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
              Prototype
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            {dataset.gpsActivities} recent GPS activities ({formatDateDisplay(dataset.dateRange.start)} –{" "}
            {formatDateDisplay(dataset.dateRange.end)}) · H3 hex grid, raw coordinates discarded
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            value={mode}
            onChange={(m) => setMode(m)}
            options={[
              { value: "turf_visits", label: "Turf War" },
              { value: "turf_koth", label: "King of the Hill" },
              { value: "fog", label: "Fog of World" },
            ]}
          />
          <SegmentedControl
            value={String(resolution) as "8" | "9" | "10"}
            onChange={(v) => setResolution(Number(v) as TerritoryResolution)}
            options={[
              { value: "8", label: "Res 8" },
              { value: "9", label: "Res 9" },
              { value: "10", label: "Res 10" },
            ]}
          />
        </div>
      </div>

      {/* Control Scoreboard Strip */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
        {mode === "fog" ? (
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
                Unique Hexes
              </div>
              <div className="mt-0.5 text-2xl font-bold tabular-nums text-[var(--text)]">
                {totals.totalHexes.toLocaleString("en-US")}
              </div>
            </div>
            <div>
              <div className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
                GPS Sessions
              </div>
              <div className="mt-0.5 text-2xl font-bold tabular-nums text-[var(--text)]">
                {dataset.gpsActivities}
              </div>
            </div>
            <div>
              <div className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
                Top Explorer
              </div>
              <div className="mt-0.5 text-2xl font-bold text-[var(--text)]">
                {explorers[0]?.name ?? "-"}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-3 items-end gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-muted)]">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: srikarColor }} />
                  Team Srikar
                </div>
                <div className="mt-0.5 text-xl font-bold tabular-nums text-[var(--text)] sm:text-2xl">
                  {totals.srikarHexes}
                  <span className="ml-1.5 text-xs font-medium text-[var(--text-muted)]">
                    {hexWord(totals.srikarHexes)} · {totals.srikarKm2.toFixed(1)} km²
                  </span>
                </div>
              </div>

              <div className="text-center">
                <div className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
                  {mode === "turf_visits" ? "Contested" : "Total"}
                </div>
                <div className="mt-0.5 font-mono-num text-sm font-semibold text-[var(--text-muted)]">
                  {mode === "turf_visits"
                    ? `${totals.contestedHexes} ${hexWord(totals.contestedHexes)}`
                    : `${totals.totalHexes} ${hexWord(totals.totalHexes)}`}
                </div>
              </div>

              <div className="text-right">
                <div className="inline-flex items-center justify-end gap-1.5 text-xs font-semibold text-[var(--text-muted)]">
                  Team Ravi
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: raviColor }} />
                </div>
                <div className="mt-0.5 text-xl font-bold tabular-nums text-[var(--text)] sm:text-2xl">
                  {totals.raviHexes}
                  <span className="ml-1.5 text-xs font-medium text-[var(--text-muted)]">
                    {hexWord(totals.raviHexes)} · {totals.raviKm2.toFixed(1)} km²
                  </span>
                </div>
              </div>
            </div>

            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
              <div
                className="h-full transition-[width] duration-300"
                style={{ width: `${sPct}%`, backgroundColor: srikarColor }}
              />
              {mode === "turf_visits" && cPct > 0 && (
                <div
                  className="h-full transition-[width] duration-300"
                  style={{ width: `${cPct}%`, backgroundColor: contestedColor }}
                />
              )}
              <div
                className="h-full transition-[width] duration-300"
                style={{ width: `${rPct}%`, backgroundColor: raviColor }}
              />
            </div>
          </div>
        )}
      </section>

      {/* Main MapLibre H3 Canvas */}
      <section className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
            <Layers className="h-3.5 w-3.5 text-[var(--text-subtle)]" />
            <span>
              Res {resolution} ({resolution === 8 ? "~460 m" : resolution === 9 ? "~174 m" : "~66 m"} hex edge)
            </span>
            {filterAthlete && (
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

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => flyToBounds(state.primaryBounds)}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)]"
            >
              <LocateFixed className="h-3 w-3" />
              Auckland
            </button>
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
          <div className="pointer-events-none absolute left-3 top-3 flex flex-wrap items-center gap-3 rounded-md border border-[var(--border)] bg-[var(--surface)]/92 px-2.5 py-1.5 text-[11px] text-[var(--text-muted)]">
            {mode === "fog" ? (
              <>
                <span className="flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-sm border"
                    style={{ borderColor: fogEdgeColor, backgroundColor: "transparent" }}
                  />
                  Cleared terrain
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-slate-900/75" />
                  Unexplored fog
                </span>
              </>
            ) : (
              <>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: srikarColor }} />
                  Srikar
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: raviColor }} />
                  Ravi
                </span>
                {mode === "turf_visits" && (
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

      {/* Bottom Balanced Bento: Explorer Leaderboard + Recent Territory Moves */}
      <div className="grid gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--text)]">Territory Standings</h2>
            <span className="text-[11px] text-[var(--text-subtle)]">
              Click a row to filter map
            </span>
          </div>

          <div className="divide-y divide-[var(--border)]">
            {explorers.map((exp, idx) => {
              const color = getTeamColor(exp.team, isDark);
              const pct = Math.max(3, (exp.uniqueHexes / maxExplorerHexes) * 100);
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
                      } else {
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
                      <div className="text-xs font-semibold text-[var(--text)]">
                        {exp.uniqueHexes} hexes
                      </div>
                      <div className="text-[10px] text-[var(--text-subtle)]">
                        {exp.areaKm2.toFixed(1)} km² · {exp.firstDiscoveries} new
                      </div>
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
            <span className="text-[11px] text-[var(--text-subtle)]">Click to zoom</span>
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
                    style={{ backgroundColor: getTeamColor(ev.team, isDark) }}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-[var(--text)]">
                      {ev.name} · {ev.type}
                    </div>
                    <div className="font-mono-num text-[10px] text-[var(--text-subtle)]">
                      {formatDateDisplay(ev.dateStr)} · {ev.distanceKm.toFixed(1)} km ·{" "}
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
    </div>
  );
}
