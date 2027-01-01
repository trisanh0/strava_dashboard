import { useId, useMemo, useRef, useState } from "react";
import {
  type DailyReplayIndex,
  formatDateDisplay,
  formatEffort,
  splitDivergingSeries,
} from "../lib/metrics";
import { type SeasonConfig, getTeamColor, getTeamShortLabel } from "../lib/seasons";

interface HeroLeadSparklineProps {
  replayIndex: DailyReplayIndex;
  season: SeasonConfig;
  isDark: boolean;
  compact?: boolean;
}

function buildLine(pts: Array<[number, number]>): string {
  if (pts.length === 0) return "";
  return pts
    .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");
}

function buildDivergingPaths(
  series: Array<[number, number | null]>,
  xOf: (idx: number) => number,
  yOf: (val: number) => number,
  zeroY: number,
): { lineD: string; areaD: string } {
  let lineD = "";
  let areaD = "";
  let seg: Array<[number, number]> = [];

  const flush = () => {
    if (seg.length === 0) return;
    lineD += (lineD ? " " : "") + buildLine(seg);
    if (seg.length >= 2) {
      const fx = seg[0][0].toFixed(1);
      const lx = seg[seg.length - 1][0].toFixed(1);
      areaD += `${areaD ? " " : ""}M${fx},${zeroY.toFixed(1)} `;
      for (const [x, y] of seg) areaD += `L${x.toFixed(1)},${y.toFixed(1)} `;
      areaD += `L${lx},${zeroY.toFixed(1)} Z`;
    }
    seg = [];
  };

  for (const [idx, val] of series) {
    if (val === null) flush();
    else seg.push([xOf(idx), yOf(val)]);
  }
  flush();

  return { lineD, areaD };
}

export function HeroLeadSparkline({
  replayIndex,
  season,
  isDark,
  compact = false,
}: HeroLeadSparklineProps) {
  const uid = useId();
  const plotRef = useRef<HTMLDivElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const teamAId = season.teams[0]?.id ?? "";
  const teamBId = season.teams[1]?.id ?? "";
  const colorA = getTeamColor(teamAId, isDark, season);
  const colorB = getTeamColor(teamBId, isDark, season);
  const labelA = getTeamShortLabel(teamAId, season);
  const labelB = getTeamShortLabel(teamBId, season);

  const W = 680;
  const H = 68;
  const padX = 6;
  const padY = 8;

  const computed = useMemo(() => {
    const diffs = replayIndex.diffSeries;
    if (diffs.length < 2) return null;

    const maxAbs = Math.max(...diffs.map((d) => Math.abs(d)), 10);
    const innerW = W - padX * 2;
    const innerH = H - padY * 2;
    const zeroY = padY + innerH / 2;
    const xOf = (i: number) => padX + (i / (diffs.length - 1)) * innerW;
    const yOf = (v: number) => zeroY - (v / maxAbs) * (innerH / 2);

    const { pos, neg } = splitDivergingSeries(diffs);
    const posPaths = buildDivergingPaths(pos, xOf, yOf, zeroY);
    const negPaths = buildDivergingPaths(neg, xOf, yOf, zeroY);

    // Find the most recent lead change (sign flip) iterating from the end.
    let lastFlipIdx: number | null = null;
    for (let i = diffs.length - 1; i > 0; i--) {
      const cur = diffs[i];
      const prev = diffs[i - 1];
      if ((cur > 0 && prev <= 0) || (cur < 0 && prev >= 0)) {
        lastFlipIdx = i;
        break;
      }
    }

    const lastIdx = diffs.length - 1;
    const peakA = replayIndex.peakLeadByTeam[teamAId];
    const peakB = replayIndex.peakLeadByTeam[teamBId];

    return {
      diffs,
      zeroY,
      xOf,
      yOf,
      posPaths,
      negPaths,
      lastIdx,
      lastFlipDate: lastFlipIdx !== null ? replayIndex.dates[lastFlipIdx] : null,
      peakA,
      peakB,
    };
  }, [replayIndex, teamAId, teamBId]);

  if (!computed) return null;

  const activeIdx = hoverIdx !== null ? hoverIdx : computed.lastIdx;
  const activeDiff = computed.diffs[activeIdx] ?? 0;
  const activeX = computed.xOf(activeIdx);
  const activeY = computed.yOf(activeDiff);
  const activeColor = activeDiff >= 0 ? colorA : colorB;
  const activeTeamLabel = activeDiff >= 0 ? labelA : labelB;
  const activeDate = replayIndex.dates[activeIdx];

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = plotRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const idx = Math.round(relX * (computed.diffs.length - 1));
    setHoverIdx(idx);
  };

  const gradA = `lead-grad-a-${uid}`;
  const gradB = `lead-grad-b-${uid}`;
  const zeroStroke = isDark ? "rgba(255,255,255,0.2)" : "rgba(9,9,11,0.16)";

  return (
    <div className={compact ? "" : "space-y-1.5"}>
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px] text-[var(--text-subtle)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[1px]" style={{ backgroundColor: colorA }} />
            <span>{labelA}</span>
          </span>

          <span className="tabular-nums text-[var(--text-muted)]">
            {hoverIdx !== null ? (
              <>
                {formatDateDisplay(activeDate)} ·{" "}
                <strong className="font-semibold text-[var(--text)]">
                  {activeTeamLabel} +{formatEffort(Math.abs(activeDiff))}
                </strong>
              </>
            ) : computed.lastFlipDate ? (
              <>Last lead change · {formatDateDisplay(computed.lastFlipDate)}</>
            ) : computed.peakA && computed.peakB ? (
              <>
                Peak{" "}
                {computed.peakA.margin >= computed.peakB.margin
                  ? `${labelA} +${formatEffort(computed.peakA.margin)}`
                  : `${labelB} +${formatEffort(computed.peakB.margin)}`}
              </>
            ) : (
              "Lead margin over season"
            )}
          </span>

          <span className="inline-flex items-center gap-1.5">
            <span>{labelB}</span>
            <span className="h-2 w-2 rounded-[1px]" style={{ backgroundColor: colorB }} />
          </span>
        </div>
      )}

      <div
        className={`relative overflow-hidden rounded-[2px] border border-[var(--border)] bg-[var(--bg)]/65 ${
          compact ? "px-1.5 py-0.5" : "px-2 py-1"
        }`}
      >
        {compact && hoverIdx !== null && (
          <div className="pointer-events-none absolute right-1.5 top-1 z-10 rounded-[2px] border border-[var(--border)] bg-[var(--surface)]/95 px-1.5 py-0.5 text-[10.5px] leading-none tabular-nums text-[var(--text-muted)]">
            {formatDateDisplay(activeDate)} ·{" "}
            <strong className="font-semibold text-[var(--text)]">
              {activeTeamLabel} +{formatEffort(Math.abs(activeDiff))}
            </strong>
          </div>
        )}
        <div
          ref={plotRef}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setHoverIdx(null)}
          className="relative cursor-crosshair touch-none"
        >
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className={
              compact
                ? "block h-[34px] w-full sm:h-[38px]"
                : "block h-[54px] w-full sm:h-[60px]"
            }
            preserveAspectRatio="none"
            role="img"
            aria-label="Season lead margin sparkline"
          >
            <defs>
              <linearGradient id={gradA} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={colorA} stopOpacity={isDark ? 0.34 : 0.28} />
                <stop offset="100%" stopColor={colorA} stopOpacity={0.02} />
              </linearGradient>
              <linearGradient id={gradB} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={colorB} stopOpacity={0.02} />
                <stop offset="100%" stopColor={colorB} stopOpacity={isDark ? 0.34 : 0.28} />
              </linearGradient>
            </defs>

            <line
              x1={padX}
              y1={computed.zeroY}
              x2={W - padX}
              y2={computed.zeroY}
              stroke={zeroStroke}
              strokeWidth={1}
              strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke"
            />

            {computed.posPaths.areaD && (
              <path d={computed.posPaths.areaD} fill={`url(#${gradA})`} />
            )}
            {computed.negPaths.areaD && (
              <path d={computed.negPaths.areaD} fill={`url(#${gradB})`} />
            )}
            {computed.posPaths.lineD && (
              <path
                d={computed.posPaths.lineD}
                fill="none"
                stroke={colorA}
                strokeWidth={1.9}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {computed.negPaths.lineD && (
              <path
                d={computed.negPaths.lineD}
                fill="none"
                stroke={colorB}
                strokeWidth={1.9}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            )}

            {hoverIdx !== null && (
              <line
                x1={activeX}
                y1={padY}
                x2={activeX}
                y2={H - padY}
                stroke={isDark ? "rgba(255,255,255,0.28)" : "rgba(9,9,11,0.22)"}
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>

          <span
            className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[var(--surface)]"
            style={{
              left: `${(activeX / W) * 100}%`,
              top: `${(activeY / H) * 100}%`,
              backgroundColor: activeColor,
            }}
          />
        </div>
      </div>
    </div>
  );
}
