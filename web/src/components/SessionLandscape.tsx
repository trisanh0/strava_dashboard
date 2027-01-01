import { memo, useEffect, useMemo, useRef, useState } from "react";
import { SegmentedControl } from "./ui";
import type { Activity } from "../lib/data";
import { formatDateDisplay, formatDuration, formatEffort } from "../lib/metrics";
import { type SeasonConfig, getTeamColor } from "../lib/seasons";

interface SessionLandscapeProps {
  yearActivities: Activity[];
  season: SeasonConfig;
  isDark: boolean;
  me?: string | null;
  onOpenAthlete: (athlete: string) => void;
  onSelectActivity?: (activity: Activity) => void;
}

type AxisMode = "distance" | "duration";

const PLOT_H = 240;
const PAD_LEFT = 38;
const PAD_RIGHT = 20;
const PAD_TOP = 16;
const PAD_BOTTOM = 26;

function buildMultiplierLines(season: SeasonConfig): Array<{ label: string; slope: number }> {
  const candidates = ["Run", "Hike", "Ride", "Walk"];
  const picked: Array<{ label: string; slope: number }> = [];
  const usedSlopes = new Set<number>();

  for (const sport of candidates) {
    const slope = season.multipliers[sport];
    if (typeof slope !== "number" || slope <= 0 || slope > 1.5) continue;
    const rounded = Number(slope.toFixed(2));
    if (usedSlopes.has(rounded)) continue;
    usedSlopes.add(rounded);
    picked.push({ label: `${rounded}× ${sport}`, slope: rounded });
    if (picked.length === 3) break;
  }

  return picked.sort((a, b) => b.slope - a.slope);
}

export const SessionLandscape = memo(function SessionLandscape({
  yearActivities,
  season,
  isDark,
  me = null,
  onOpenAthlete,
  onSelectActivity,
}: SessionLandscapeProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(520);
  const [axisMode, setAxisMode] = useState<AxisMode>("distance");
  const [sportFilter, setSportFilter] = useState<string>("All");
  const [onlyMe, setOnlyMe] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  useEffect(() => {
    if (!me && onlyMe) {
      setOnlyMe(false);
    }
  }, [me, onlyMe]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 0) setWidth(Math.max(260, Math.round(w)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const sportPills = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of yearActivities) {
      if (a.effort <= 0) continue;
      counts.set(a.type, (counts.get(a.type) ?? 0) + 1);
    }
    const top = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name]) => name);
    return ["All", ...top];
  }, [yearActivities]);

  const filtered = useMemo(() => {
    return yearActivities.filter((a) => {
      if (a.effort <= 0) return false;
      if (onlyMe && me && a.name !== me) return false;
      if (sportFilter !== "All" && a.type !== sportFilter) return false;
      if (axisMode === "distance" && a.distanceKm <= 0) return false;
      if (axisMode === "duration" && a.timeMin <= 0) return false;
      return true;
    });
  }, [yearActivities, sportFilter, axisMode, onlyMe, me]);

  const stats = useMemo(() => {
    if (filtered.length === 0) {
      return { count: 0, medianEffort: 0, top: null as Activity | null };
    }
    const effs = filtered.map((a) => a.effort).sort((a, b) => a - b);
    const mid = Math.floor(effs.length / 2);
    const medianEffort =
      effs.length % 2 === 0 ? (effs[mid - 1] + effs[mid]) / 2 : effs[mid];
    let top = filtered[0];
    for (const a of filtered) {
      if (a.effort > top.effort) top = a;
    }
    return { count: filtered.length, medianEffort, top };
  }, [filtered]);

  const multiplierLines = useMemo(() => buildMultiplierLines(season), [season]);
  const gridColor = isDark ? "rgba(255,255,255,0.07)" : "rgba(9,9,11,0.08)";
  const mutedColor = isDark ? "#a1a1aa" : "#71717a";
  const ringColor = isDark ? "#fafafa" : "#09090b";

  const plotW = Math.max(120, width - PAD_LEFT - PAD_RIGHT);
  const plotH = PLOT_H - PAD_TOP - PAD_BOTTOM;

  const { maxX, maxY, xTicks, yTicks } = useMemo(() => {
    const rawMaxX =
      filtered.length > 0
        ? Math.max(
            ...filtered.map((a) => (axisMode === "distance" ? a.distanceKm : a.timeMin / 60)),
          )
        : 10;
    const rawMaxY = filtered.length > 0 ? Math.max(...filtered.map((a) => a.effort)) : 10;

    const xStep = axisMode === "distance" ? (rawMaxX > 50 ? 25 : rawMaxX > 20 ? 10 : 5) : rawMaxX > 4 ? 2 : 1;
    const mX = Math.max(xStep, Math.ceil((rawMaxX * 1.05) / xStep) * xStep);
    const yStep = rawMaxY > 30 ? 10 : rawMaxY > 15 ? 5 : 2;
    const mY = Math.max(yStep, Math.ceil((rawMaxY * 1.08) / yStep) * yStep);

    const xt: number[] = [];
    for (let v = 0; v <= mX; v += xStep) xt.push(v);
    const yt: number[] = [];
    for (let v = 0; v <= mY; v += yStep) yt.push(v);
    return { maxX: mX, maxY: mY, xTicks: xt, yTicks: yt };
  }, [filtered, axisMode]);

  const xOf = (val: number) => PAD_LEFT + (val / maxX) * plotW;
  const yOf = (val: number) => PAD_TOP + plotH * (1 - val / maxY);

  const hovered = hoveredId ? filtered.find((a) => a.id === hoveredId) ?? null : null;
  const hoverX = hovered ? xOf(axisMode === "distance" ? hovered.distanceKm : hovered.timeMin / 60) : 0;
  const hoverY = hovered ? yOf(hovered.effort) : 0;
  const tooltipLeft = Math.max(8, Math.min(width - 190, hoverX + (hoverX > width * 0.6 ? -190 : 12)));
  const tooltipTop = Math.max(8, Math.min(PLOT_H - 92, hoverY - 24));

  return (
    <div className="flex h-full flex-col justify-between gap-3">
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">
              Activities by Effort
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {me && (
              <SegmentedControl
                value={onlyMe ? "me" : "all"}
                onChange={(v) => setOnlyMe(v === "me")}
                options={[
                  { value: "all", label: "All" },
                  { value: "me", label: "Me" },
                ]}
              />
            )}
            <SegmentedControl
              value={axisMode}
              onChange={setAxisMode}
              options={[
                { value: "distance", label: "Distance" },
                { value: "duration", label: "Duration" },
              ]}
            />
          </div>
        </div>

        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
          {sportPills.map((sp) => {
            const active = sportFilter === sp;
            return (
              <button
                key={sp}
                type="button"
                onClick={() => setSportFilter(sp)}
                className={`shrink-0 rounded-[3px] border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                  active
                    ? "border-[var(--text)] bg-[var(--text)] text-[var(--bg)]"
                    : "border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
                }`}
              >
                {sp}
              </button>
            );
          })}
        </div>
      </div>

      <div ref={wrapRef} className="relative w-full">
        <svg
          width={width}
          height={PLOT_H}
          viewBox={`0 0 ${width} ${PLOT_H}`}
          className="block"
          onMouseLeave={() => setHoveredId(null)}
          role="img"
          aria-label="Scatter plot of all sessions"
        >
          {/* Y grid & labels */}
          {yTicks.map((t) => {
            const y = yOf(t);
            return (
              <g key={`y-${t}`}>
                <line x1={PAD_LEFT} y1={y} x2={width - PAD_RIGHT} y2={y} stroke={gridColor} strokeWidth={1} />
                <text x={PAD_LEFT - 7} y={y + 3.5} textAnchor="end" fontSize={9.5} fill={mutedColor} className="tabular-nums">
                  {t}
                </text>
              </g>
            );
          })}

          {/* X labels (thin cleanly on narrow screens so labels never touch) */}
          {(() => {
            const avgGap = plotW / Math.max(1, xTicks.length - 1);
            const thin = avgGap < 52;
            const visible: number[] = [];
            let lastX = -Infinity;
            xTicks.forEach((t, idx) => {
              const x = xOf(t);
              const isLast = idx === xTicks.length - 1;
              if (!thin) {
                visible.push(t);
                lastX = x;
                return;
              }
              if (idx === 0 || (idx % 2 === 0 && !isLast) || (isLast && x - lastX >= 68)) {
                visible.push(t);
                lastX = x;
              }
            });
            return visible.map((t, idx) => {
              const x = xOf(t);
              const isFirst = t === xTicks[0];
              const isLast = idx === visible.length - 1 && t === xTicks[xTicks.length - 1];
              const anchor = isLast ? "end" : isFirst ? "start" : "middle";
              return (
                <text
                  key={`x-${t}`}
                  x={x}
                  y={PLOT_H - 7}
                  textAnchor={anchor}
                  fontSize={9.5}
                  fill={mutedColor}
                  className="tabular-nums"
                >
                  {axisMode === "distance" ? `${t} km` : `${t}h`}
                </text>
              );
            });
          })()}

          {/* Multiplier reference slopes when Distance + All */}
          {axisMode === "distance" &&
            sportFilter === "All" &&
            multiplierLines.map((ml) => {
              const xEndVal = Math.min(maxX, maxY / ml.slope);
              const yEndVal = Math.min(maxY, maxX * ml.slope);
              const x2 = xOf(xEndVal);
              const y2 = yOf(yEndVal);
              return (
                <g key={ml.label}>
                  <line
                    x1={xOf(0)}
                    y1={yOf(0)}
                    x2={x2}
                    y2={y2}
                    stroke={mutedColor}
                    strokeWidth={1}
                    strokeDasharray="3 4"
                    opacity={isDark ? 0.32 : 0.36}
                  />
                  <text
                    x={Math.min(width - PAD_RIGHT - 2, x2 - 4)}
                    y={Math.max(PAD_TOP + 10, y2 + (ml.slope < 0.3 ? -5 : 11))}
                    textAnchor="end"
                    fontSize={9}
                    fill={mutedColor}
                    opacity={0.75}
                  >
                    {ml.label}
                  </text>
                </g>
              );
            })}

          {/* Scatter points */}
          {filtered.map((a) => {
            const xVal = axisMode === "distance" ? a.distanceKm : a.timeMin / 60;
            const cx = xOf(xVal);
            const cy = yOf(a.effort);
            const r = Math.max(2.4, Math.min(5.5, 2.2 + Math.sqrt(Math.max(0, a.effort)) * 0.45));
            const color = getTeamColor(a.team, isDark, season);
            const isHovered = hoveredId === a.id;
            const isMe = Boolean(me && a.name === me && !onlyMe);
            return (
              <circle
                key={a.id}
                cx={cx}
                cy={cy}
                r={isHovered ? r + 2 : isMe ? r + 0.6 : r}
                fill={color}
                fillOpacity={isHovered ? 0.95 : isMe ? 0.85 : me && !onlyMe ? (isDark ? 0.25 : 0.22) : isDark ? 0.44 : 0.4}
                stroke={isHovered ? ringColor : isMe ? ringColor : "none"}
                strokeOpacity={isHovered ? 1 : 0.45}
                strokeWidth={isHovered ? 1.5 : isMe ? 0.8 : 0}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredId(a.id)}
                onClick={() => (onSelectActivity ? onSelectActivity(a) : onOpenAthlete(a.name))}
              />
            );
          })}
        </svg>

        {hovered && (
          <div
            className="pointer-events-none absolute z-20 w-[178px] rounded-[4px] border border-[var(--border-strong)] bg-[var(--surface)]/95 px-3 py-2 text-[11px] shadow-lg backdrop-blur-sm"
            style={{ left: tooltipLeft, top: tooltipTop }}
          >
            <div className="flex items-center gap-1.5 font-semibold text-[var(--text)]">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: getTeamColor(hovered.team, isDark, season) }}
              />
              <span className="truncate">{hovered.name}</span>
            </div>
            <div className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">
              {hovered.type} · {formatDateDisplay(hovered.dateStr)}
            </div>
            <div className="mt-1 flex items-center justify-between tabular-nums text-[10.5px] text-[var(--text)]">
              <span>{hovered.distanceKm.toFixed(1)} km · {formatDuration(hovered.timeMin)}</span>
              <strong>{formatEffort(hovered.effort)}</strong>
            </div>
          </div>
        )}
      </div>

      {/* Matching 3-stat footer strip */}
      <div className="grid grid-cols-3 gap-2 border-t border-[var(--border)] pt-2.5 text-xs tabular-nums">
        <div>
          <div className="text-[10.5px] text-[var(--text-subtle)]">Activities</div>
          <div className="font-semibold text-[var(--text)]">
            {stats.count.toLocaleString("en-US")}
          </div>
        </div>
        <div>
          <div className="text-[10.5px] text-[var(--text-subtle)]">Median effort</div>
          <div className="font-semibold text-[var(--text)]">
            {formatEffort(stats.medianEffort)}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[10.5px] text-[var(--text-subtle)]">Highest effort</div>
          {stats.top ? (
            <button
              type="button"
              onClick={() =>
                onSelectActivity
                  ? onSelectActivity(stats.top!)
                  : onOpenAthlete(stats.top!.name)
              }
              className="truncate font-semibold text-[var(--text)] hover:underline"
            >
              {stats.top.name} ({formatEffort(stats.top.effort)})
            </button>
          ) : (
            <div className="font-semibold text-[var(--text)]">-</div>
          )}
        </div>
      </div>
    </div>
  );
});
