import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  type DailyReplayIndex,
  formatDateDisplay,
  formatEffort,
  splitDivergingSeries,
} from "../lib/metrics";
import { type SeasonConfig, getTeamColor, getTeamShortLabel } from "../lib/seasons";

interface SeasonSwingChartProps {
  replayIndex: DailyReplayIndex;
  season: SeasonConfig;
  playDayIdx: number;
  mode: "margin" | "totals";
  isDark: boolean;
  onScrubDay?: (dayIdx: number) => void;
  onScrubStart?: () => void;
}

const CHART_H = 256;
const PAD_LEFT = 46;
const PAD_RIGHT = 16;
const PAD_TOP = 26;
const PAD_BOTTOM = 26;

function buildPolylinePath(points: Array<[number, number]>): string {
  if (points.length === 0) return "";
  let d = `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    d += ` L ${points[i][0].toFixed(1)} ${points[i][1].toFixed(1)}`;
  }
  return d;
}

function buildSegmentedDivergingPaths(
  pts: Array<[number, number | null]>,
  xOf: (idx: number) => number,
  yOf: (val: number) => number,
  zeroY: number,
): { lineD: string; areaD: string } {
  let lineD = "";
  let areaD = "";
  let segment: Array<[number, number]> = [];

  const flush = () => {
    if (segment.length === 0) return;
    lineD += (lineD ? " " : "") + buildPolylinePath(segment);
    if (segment.length >= 2) {
      const firstX = segment[0][0].toFixed(1);
      const lastX = segment[segment.length - 1][0].toFixed(1);
      areaD += `${areaD ? " " : ""}M ${firstX} ${zeroY.toFixed(1)}`;
      for (const [sx, sy] of segment) {
        areaD += ` L ${sx.toFixed(1)} ${sy.toFixed(1)}`;
      }
      areaD += ` L ${lastX} ${zeroY.toFixed(1)} Z`;
    }
    segment = [];
  };

  for (const [xIdx, val] of pts) {
    if (val === null) {
      flush();
    } else {
      segment.push([xOf(xIdx), yOf(val)]);
    }
  }
  flush();

  return { lineD, areaD };
}

export function SeasonSwingChart({
  replayIndex,
  season,
  playDayIdx,
  mode,
  isDark,
  onScrubDay,
  onScrubStart,
}: SeasonSwingChartProps) {
  const uid = useId().replace(/:/g, "");
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef(false);
  const [width, setWidth] = useState(640);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 0) setWidth(Math.max(280, Math.round(w)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const totalDays = replayIndex.dates.length;
  const lastIdx = Math.max(0, totalDays - 1);
  const clampedPlayIdx = Math.max(0, Math.min(lastIdx, playDayIdx));

  const plotW = Math.max(120, width - PAD_LEFT - PAD_RIGHT);
  const plotH = CHART_H - PAD_TOP - PAD_BOTTOM;

  const teamAId = season.teams[0]?.id ?? replayIndex.teamIds[0] ?? "";
  const teamBId = season.teams[1]?.id ?? replayIndex.teamIds[1] ?? "";
  const teamALabel = teamAId ? getTeamShortLabel(teamAId, season) : "Team A";
  const teamBLabel = teamBId ? getTeamShortLabel(teamBId, season) : "Team B";
  const teamAColor = teamAId ? getTeamColor(teamAId, isDark, season) : isDark ? "#F97316" : "#EA580C";
  const teamBColor = teamBId ? getTeamColor(teamBId, isDark, season) : isDark ? "#3B82F6" : "#2563EB";
  const peakALead = teamAId ? replayIndex.peakLeadByTeam[teamAId] ?? null : null;
  const peakBLead = teamBId ? replayIndex.peakLeadByTeam[teamBId] ?? null : null;
  const gridColor = isDark ? "rgba(255,255,255,0.07)" : "rgba(15,23,42,0.08)";
  const zeroColor = isDark ? "rgba(255,255,255,0.18)" : "rgba(15,23,42,0.22)";
  const mutedColor = isDark ? "#94a3b8" : "#64748b";
  const textColor = isDark ? "#f3f5f8" : "#0d1117";
  const surfaceColor = isDark ? "#0f1218" : "#ffffff";

  const xOf = (idx: number) => PAD_LEFT + (lastIdx > 0 ? (idx / lastIdx) * plotW : plotW / 2);

  const marginGeometry = useMemo(() => {
    if (totalDays === 0) return null;
    const absMax = Math.max(...replayIndex.diffSeries.map((d) => Math.abs(d)), 50);
    const yBound = Math.max(100, Math.ceil(absMax / 100) * 100);
    const yOf = (val: number) => PAD_TOP + plotH * (1 - (val + yBound) / (2 * yBound));
    const zeroY = yOf(0);
    const { pos, neg } = splitDivergingSeries(replayIndex.diffSeries);
    const posPaths = buildSegmentedDivergingPaths(pos, xOf, yOf, zeroY);
    const negPaths = buildSegmentedDivergingPaths(neg, xOf, yOf, zeroY);
    const ticks = [yBound, yBound / 2, 0, -yBound / 2, -yBound];
    return { yBound, yOf, zeroY, posPaths, negPaths, ticks };
  }, [replayIndex.diffSeries, totalDays, plotW, plotH]);

  const totalsGeometry = useMemo(() => {
    if (totalDays === 0) return null;
    const aCum = replayIndex.teamCum[teamAId] ?? [];
    const bCum = replayIndex.teamCum[teamBId] ?? [];
    const maxVal = Math.max(...aCum, ...bCum, 100);
    const yMax = Math.ceil(maxVal / 500) * 500;
    const yOf = (val: number) => PAD_TOP + plotH * (1 - val / yMax);
    const aLine = buildPolylinePath(aCum.map((v, i) => [xOf(i), yOf(v)]));
    const bLine = buildPolylinePath(bCum.map((v, i) => [xOf(i), yOf(v)]));
    const step = yMax / 4;
    const ticks = [yMax, step * 3, step * 2, step, 0];
    return { yMax, yOf, aLine, bLine, ticks };
  }, [replayIndex.teamCum, teamAId, teamBId, totalDays, plotW, plotH]);

  const dayFromClientX = (clientX: number): number => {
    const svg = svgRef.current;
    if (!svg || lastIdx <= 0) return 0;
    const rect = svg.getBoundingClientRect();
    const relX = clientX - rect.left - PAD_LEFT;
    const frac = Math.max(0, Math.min(1, relX / plotW));
    return Math.round(frac * lastIdx);
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!onScrubDay) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    onScrubStart?.();
    const idx = dayFromClientX(e.clientX);
    setHoverIdx(idx);
    onScrubDay(idx);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const idx = dayFromClientX(e.clientX);
    setHoverIdx(idx);
    if (draggingRef.current && onScrubDay) {
      onScrubDay(idx);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  if (totalDays === 0) return null;

  const playheadX = xOf(clampedPlayIdx);
  const showDimmedRight = clampedPlayIdx < lastIdx;
  const activeFrame = replayIndex.frames[clampedPlayIdx];
  const hoverFrame = hoverIdx !== null ? replayIndex.frames[hoverIdx] : null;
  const hoverX = hoverIdx !== null ? xOf(hoverIdx) : 0;

  // Compact month tick thinning on narrow widths
  const minLabelGapPx = width < 480 ? 38 : 28;
  const visibleMonthTicks: Array<{ monthNum: number; label: string; x: number }> = [];
  let lastTickX = -Infinity;
  for (const m of replayIndex.monthStartIndices) {
    const mx = xOf(m.dayIdx);
    if (mx - lastTickX >= minLabelGapPx) {
      visibleMonthTicks.push({ monthNum: m.monthNum, label: m.label, x: mx });
      lastTickX = mx;
    }
  }

  const tooltipLeft = Math.max(8, Math.min(width - 196, hoverX + (hoverX > width * 0.62 ? -196 : 12)));

  return (
    <div ref={wrapperRef} className="relative w-full select-none">
      <svg
        ref={svgRef}
        width={width}
        height={CHART_H}
        viewBox={`0 0 ${width} ${CHART_H}`}
        className={`block touch-none ${onScrubDay ? "cursor-ew-resize" : "cursor-crosshair"}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          if (!draggingRef.current) setHoverIdx(null);
        }}
        role="slider"
        aria-label={mode === "margin" ? "Team lead margin timeline" : "Cumulative team effort timeline"}
        aria-valuemin={0}
        aria-valuemax={lastIdx}
        aria-valuenow={clampedPlayIdx}
        aria-valuetext={activeFrame ? formatDateDisplay(activeFrame.dateStr) : ""}
      >
        <defs>
          <clipPath id={`${uid}-left`}>
            <rect x={0} y={0} width={Math.max(0, playheadX)} height={CHART_H} />
          </clipPath>
          <clipPath id={`${uid}-right`}>
            <rect x={playheadX} y={0} width={Math.max(0, width - playheadX)} height={CHART_H} />
          </clipPath>
        </defs>

        {/* Horizontal gridlines + Y ticks */}
        {mode === "margin" && marginGeometry && (
          <>
            {marginGeometry.ticks.map((tick) => {
              const y = marginGeometry.yOf(tick);
              const isZero = tick === 0;
              return (
                <g key={tick}>
                  <line
                    x1={PAD_LEFT}
                    y1={y}
                    x2={width - PAD_RIGHT}
                    y2={y}
                    stroke={isZero ? zeroColor : gridColor}
                    strokeWidth={1}
                  />
                  <text
                    x={PAD_LEFT - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    fontSize={10}
                    fill={mutedColor}
                    className="font-mono-num"
                  >
                    {tick === 0 ? "0" : tick > 0 ? `+${Math.round(tick)}` : String(Math.round(tick))}
                  </text>
                </g>
              );
            })}

            {/* Dimmed future preview */}
            {showDimmedRight && (
              <g clipPath={`url(#${uid}-right)`} opacity={0.22}>
                <path d={marginGeometry.posPaths.areaD} fill={teamAColor} fillOpacity={0.2} />
                <path d={marginGeometry.posPaths.lineD} fill="none" stroke={teamAColor} strokeWidth={1.6} />
                <path d={marginGeometry.negPaths.areaD} fill={teamBColor} fillOpacity={0.2} />
                <path d={marginGeometry.negPaths.lineD} fill="none" stroke={teamBColor} strokeWidth={1.6} />
              </g>
            )}

            {/* Vivid played portion */}
            <g clipPath={`url(#${uid}-left)`}>
              <path
                d={marginGeometry.posPaths.areaD}
                fill={teamAColor}
                fillOpacity={isDark ? 0.22 : 0.16}
              />
              <path
                d={marginGeometry.posPaths.lineD}
                fill="none"
                stroke={teamAColor}
                strokeWidth={2}
                strokeLinejoin="round"
              />
              <path
                d={marginGeometry.negPaths.areaD}
                fill={teamBColor}
                fillOpacity={isDark ? 0.22 : 0.16}
              />
              <path
                d={marginGeometry.negPaths.lineD}
                fill="none"
                stroke={teamBColor}
                strokeWidth={2}
                strokeLinejoin="round"
              />
            </g>

            {/* Crossover marker */}
            {replayIndex.crossoverIdx !== null && (
              <g>
                <line
                  x1={xOf(replayIndex.crossoverIdx)}
                  y1={PAD_TOP}
                  x2={xOf(replayIndex.crossoverIdx)}
                  y2={PAD_TOP + plotH}
                  stroke={mutedColor}
                  strokeWidth={1}
                  strokeDasharray="3 3"
                  opacity={0.75}
                />
                <text
                  x={xOf(replayIndex.crossoverIdx)}
                  y={PAD_TOP - 8}
                  textAnchor="middle"
                  fontSize={10}
                  fill={mutedColor}
                >
                  Flipped {formatDateDisplay(replayIndex.dates[replayIndex.crossoverIdx]).replace(/, \d{4}$/, "")}
                </text>
              </g>
            )}

            {/* Peak markers */}
            {peakBLead && (
              <g>
                <circle
                  cx={xOf(peakBLead.dayIdx)}
                  cy={marginGeometry.yOf(-peakBLead.margin)}
                  r={3.5}
                  fill={teamBColor}
                  stroke={surfaceColor}
                  strokeWidth={1.5}
                />
                {width >= 520 && (
                  <text
                    x={xOf(peakBLead.dayIdx)}
                    y={Math.min(PAD_TOP + plotH - 4, marginGeometry.yOf(-peakBLead.margin) + 14)}
                    textAnchor="middle"
                    fontSize={9.5}
                    fill={mutedColor}
                  >
                    Peak +{Math.round(peakBLead.margin)}
                  </text>
                )}
              </g>
            )}

            {peakALead && (
              <g>
                <circle
                  cx={xOf(peakALead.dayIdx)}
                  cy={marginGeometry.yOf(peakALead.margin)}
                  r={3.5}
                  fill={teamAColor}
                  stroke={surfaceColor}
                  strokeWidth={1.5}
                />
                {width >= 520 && (
                  <text
                    x={Math.min(width - PAD_RIGHT - 28, xOf(peakALead.dayIdx))}
                    y={Math.max(PAD_TOP + 10, marginGeometry.yOf(peakALead.margin) - 8)}
                    textAnchor="middle"
                    fontSize={9.5}
                    fill={mutedColor}
                  >
                    Peak +{Math.round(peakALead.margin)}
                  </text>
                )}
              </g>
            )}
          </>
        )}

        {mode === "totals" && totalsGeometry && (
          <>
            {totalsGeometry.ticks.map((tick) => {
              const y = totalsGeometry.yOf(tick);
              return (
                <g key={tick}>
                  <line
                    x1={PAD_LEFT}
                    y1={y}
                    x2={width - PAD_RIGHT}
                    y2={y}
                    stroke={tick === 0 ? zeroColor : gridColor}
                    strokeWidth={1}
                  />
                  <text
                    x={PAD_LEFT - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    fontSize={10}
                    fill={mutedColor}
                    className="font-mono-num"
                  >
                    {Math.round(tick).toLocaleString("en-US")}
                  </text>
                </g>
              );
            })}

            {showDimmedRight && (
              <g clipPath={`url(#${uid}-right)`} opacity={0.22}>
                <path d={totalsGeometry.aLine} fill="none" stroke={teamAColor} strokeWidth={1.8} />
                <path d={totalsGeometry.bLine} fill="none" stroke={teamBColor} strokeWidth={1.8} />
              </g>
            )}

            <g clipPath={`url(#${uid}-left)`}>
              <path
                d={totalsGeometry.aLine}
                fill="none"
                stroke={teamAColor}
                strokeWidth={2.3}
                strokeLinejoin="round"
              />
              <path
                d={totalsGeometry.bLine}
                fill="none"
                stroke={teamBColor}
                strokeWidth={2.3}
                strokeLinejoin="round"
              />
            </g>

            {/* Legend */}
            <g transform={`translate(${width - PAD_RIGHT - 156}, 10)`}>
              <line x1={0} y1={0} x2={12} y2={0} stroke={teamAColor} strokeWidth={2.5} strokeLinecap="round" />
              <text x={17} y={3.5} fontSize={10.5} fill={mutedColor}>{teamALabel}</text>
              <line x1={74} y1={0} x2={86} y2={0} stroke={teamBColor} strokeWidth={2.5} strokeLinecap="round" />
              <text x={91} y={3.5} fontSize={10.5} fill={mutedColor}>{teamBLabel}</text>
            </g>
          </>
        )}

        {/* Month X-axis labels */}
        {visibleMonthTicks.map((m) => (
          <text
            key={m.monthNum}
            x={m.x}
            y={CHART_H - 7}
            textAnchor="start"
            fontSize={10}
            fill={mutedColor}
          >
            {m.label}
          </text>
        ))}

        {/* Hover crosshair */}
        {hoverIdx !== null && hoverIdx !== clampedPlayIdx && (
          <line
            x1={hoverX}
            y1={PAD_TOP}
            x2={hoverX}
            y2={PAD_TOP + plotH}
            stroke={mutedColor}
            strokeWidth={1}
            strokeDasharray="2 3"
            opacity={0.45}
          />
        )}

        {/* Active playhead */}
        {showDimmedRight && (
          <line
            x1={playheadX}
            y1={PAD_TOP}
            x2={playheadX}
            y2={PAD_TOP + plotH}
            stroke={textColor}
            strokeWidth={1.25}
            opacity={0.6}
          />
        )}

        {mode === "margin" && marginGeometry && activeFrame && (
          <circle
            cx={playheadX}
            cy={marginGeometry.yOf(activeFrame.diff)}
            r={4.5}
            fill={activeFrame.diff >= 0 ? teamAColor : teamBColor}
            stroke={surfaceColor}
            strokeWidth={2}
          />
        )}

        {mode === "totals" && totalsGeometry && activeFrame && (
          <>
            <circle
              cx={playheadX}
              cy={totalsGeometry.yOf(activeFrame.teamEffort[teamAId] ?? 0)}
              r={4.5}
              fill={teamAColor}
              stroke={surfaceColor}
              strokeWidth={2}
            />
            <circle
              cx={playheadX}
              cy={totalsGeometry.yOf(activeFrame.teamEffort[teamBId] ?? 0)}
              r={4.5}
              fill={teamBColor}
              stroke={surfaceColor}
              strokeWidth={2}
            />
          </>
        )}
      </svg>

      {/* Lightweight floating tooltip */}
      {hoverFrame && (
        <div
          className="pointer-events-none absolute top-2 z-20 w-[184px] rounded-lg border border-[var(--border-strong)] bg-[var(--surface)]/95 px-3 py-2 text-[11px] shadow-lg backdrop-blur-sm"
          style={{ left: tooltipLeft }}
        >
          <div className="font-semibold text-[var(--text)]">
            {formatDateDisplay(hoverFrame.dateStr)}
          </div>
          <div className="mt-1 flex items-center justify-between tabular-nums text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: teamAColor }} />
              {teamALabel}
            </span>
            <span className="font-medium text-[var(--text)]">
              {formatEffort(hoverFrame.teamEffort[teamAId] ?? 0)}
            </span>
          </div>
          <div className="flex items-center justify-between tabular-nums text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: teamBColor }} />
              {teamBLabel}
            </span>
            <span className="font-medium text-[var(--text)]">
              {formatEffort(hoverFrame.teamEffort[teamBId] ?? 0)}
            </span>
          </div>
          <div className="mt-1 border-t border-[var(--border)] pt-1 font-mono-num text-[10px] text-[var(--text)]">
            {hoverFrame.diff >= 0 ? teamALabel : teamBLabel} +{formatEffort(Math.abs(hoverFrame.diff))}
          </div>
          {hoverFrame.topMover && (
            <div className="mt-0.5 truncate text-[10px] text-[var(--text-subtle)]">
              Top day: {hoverFrame.topMover.name} ({hoverFrame.topMover.effort.toFixed(1)})
            </div>
          )}
        </div>
      )}
    </div>
  );
}
