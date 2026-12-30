import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Pause, Play, RotateCcw } from "lucide-react";
import type * as echarts from "echarts";
import { ActivityMatrix } from "../components/ActivityMatrix";
import { EChart, chartThemeColors } from "../components/EChart";
import { SeasonSwingChart } from "../components/SeasonSwingChart";
import { SessionLandscape } from "../components/SessionLandscape";
import { Card, SegmentedControl, Select } from "../components/ui";
import {
  COMPETITION_END,
  COMPETITION_START,
  GROUP_DISTANCE_GOAL,
  getTeamColor,
} from "../lib/constants";
import { type Activity, addDays, daysBetween } from "../lib/data";
import {
  type DailyReplayAthlete,
  computeDailyReplayIndex,
  computeSeasonRecords,
  computeStandings,
  computeWeeklyTeamBreakdown,
  formatDateDisplay,
  formatDuration,
  formatEffort,
  runMonteCarloWinProb,
} from "../lib/metrics";

interface SeasonViewProps {
  yearActivities: Activity[];
  year: number;
  todayStr: string;
  isDark: boolean;
  onOpenAthlete: (athlete: string) => void;
  onOpenMatchup: (a1: string, a2: string) => void;
}

type LadderMetric = "effort" | "distanceKm" | "elevationM" | "sessions";
type LadderScope = "replay" | "month" | "30d";

const ROW_H = 52;

function MiniSparkline({
  values,
  color,
  activeMonth,
}: {
  values: number[];
  color: string;
  activeMonth: number;
}) {
  if (values.length === 0) return null;
  const max = Math.max(...values, 1);
  const w = 72;
  const h = 20;
  const pad = 2;
  const innerW = w - pad * 2;
  const innerH = h - pad * 2;
  const step = values.length > 1 ? innerW / (values.length - 1) : 0;

  const toPt = (v: number, i: number): [number, number] => [
    pad + (values.length > 1 ? i * step : innerW / 2),
    pad + innerH - (v / max) * innerH,
  ];

  const allPts = values.map((v, i) => toPt(v, i));
  const fullLine = allPts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const activeCount = Math.max(1, Math.min(values.length, activeMonth));
  const activePts = allPts.slice(0, activeCount);
  const activeLine = activePts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const [lastX, lastY] = activePts[activePts.length - 1];

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="shrink-0 overflow-visible" aria-hidden="true">
      {activeCount < values.length && (
        <polyline
          points={fullLine}
          fill="none"
          stroke={color}
          strokeWidth={1.2}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeOpacity={0.2}
        />
      )}
      <polyline
        points={activeLine}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeOpacity={0.85}
      />
      <circle cx={lastX} cy={lastY} r={2.2} fill={color} />
    </svg>
  );
}

const WeeklyRhythmCard = memo(function WeeklyRhythmCard({
  yearActivities,
  isDark,
}: {
  yearActivities: Activity[];
  isDark: boolean;
}) {
  const [metric, setMetric] = useState<"effort" | "sessions">("effort");
  const tc = chartThemeColors(isDark);
  const srikarColor = getTeamColor("Srikar", isDark);
  const raviColor = getTeamColor("Ravi", isDark);

  const breakdown = useMemo(() => computeWeeklyTeamBreakdown(yearActivities), [yearActivities]);

  const option = useMemo<echarts.EChartsOption>(() => {
    const totals = breakdown.days.map((d) =>
      metric === "effort" ? d.totalEffort : d.totalSessions,
    );
    const maxVal = Math.max(...totals, 1);

    return {
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const arr = Array.isArray(params) ? params : [params];
          const idx = (arr[0] as { dataIndex?: number })?.dataIndex ?? 0;
          const row = breakdown.days[idx];
          if (!row) return "";
          if (metric === "effort") {
            return `<strong>${row.day}</strong><br/>Srikar: ${formatEffort(row.srikarEffort)}<br/>Ravi: ${formatEffort(row.raviEffort)}<br/>Total: <strong>${formatEffort(row.totalEffort)}</strong>`;
          }
          return `<strong>${row.day}</strong><br/>Srikar: ${row.srikarSessions}<br/>Ravi: ${row.raviSessions}<br/>Total: <strong>${row.totalSessions}</strong>`;
        },
      },
      legend: {
        top: 0,
        right: 0,
        icon: "roundRect",
        itemWidth: 9,
        itemHeight: 9,
        textStyle: { color: tc.muted, fontSize: 10.5 },
      },
      grid: { left: 6, right: 6, top: 28, bottom: 24, containLabel: true },
      xAxis: {
        type: "category",
        data: breakdown.days.map((d) => d.shortDay),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: tc.muted, fontSize: 10.5 },
      },
      yAxis: {
        type: "value",
        max: Math.ceil(maxVal * 1.18),
        splitLine: { lineStyle: { color: tc.grid } },
        axisLabel: { color: tc.muted, fontSize: 9.5 },
      },
      series: [
        {
          name: "Srikar",
          type: "bar",
          stack: "wk",
          barMaxWidth: 32,
          itemStyle: { color: srikarColor },
          data: breakdown.days.map((d) =>
            metric === "effort" ? Number(d.srikarEffort.toFixed(1)) : d.srikarSessions,
          ),
        },
        {
          name: "Ravi",
          type: "bar",
          stack: "wk",
          barMaxWidth: 32,
          itemStyle: { color: raviColor, borderRadius: [4, 4, 0, 0] },
          label: {
            show: true,
            position: "top",
            color: tc.muted,
            fontSize: 9.5,
            formatter: (p: unknown) => {
              const t = totals[(p as { dataIndex: number }).dataIndex] ?? 0;
              return String(Math.round(t));
            },
          },
          data: breakdown.days.map((d) =>
            metric === "effort" ? Number(d.raviEffort.toFixed(1)) : d.raviSessions,
          ),
        },
      ],
    };
  }, [breakdown, metric, tc, srikarColor, raviColor]);

  return (
    <Card className="flex flex-col justify-between gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-[var(--text)]">By Day of Week</h2>
        <SegmentedControl
          value={metric}
          onChange={setMetric}
          options={[
            { value: "effort", label: "Effort" },
            { value: "sessions", label: "Sessions" },
          ]}
        />
      </div>

      <EChart option={option} height={240} isDark={isDark} />

      <div className="grid grid-cols-3 gap-2 border-t border-[var(--border)] pt-2.5 text-xs tabular-nums">
        <div>
          <div className="text-[10.5px] text-[var(--text-subtle)]">Peak day</div>
          <div className="font-semibold text-[var(--text)]">
            {breakdown.peakDay.shortDay} ({Math.round(breakdown.peakDay.totalEffort)})
          </div>
        </div>
        <div>
          <div className="text-[10.5px] text-[var(--text-subtle)]">Weekend share</div>
          <div className="font-semibold text-[var(--text)]">
            {breakdown.weekendEffortPct.toFixed(1)}%
          </div>
        </div>
        <div>
          <div className="text-[10.5px] text-[var(--text-subtle)]">Weekend lead</div>
          <div className="font-semibold text-[var(--text)]">
            {breakdown.weekendLeader.team} +{Math.round(breakdown.weekendLeader.margin)}
          </div>
        </div>
      </div>
    </Card>
  );
});

const TeamRosterShareCard = memo(function TeamRosterShareCard({
  yearActivities,
  winProb,
  isDark,
  onOpenAthlete,
}: {
  yearActivities: Activity[];
  winProb: ReturnType<typeof runMonteCarloWinProb>;
  isDark: boolean;
  onOpenAthlete: (athlete: string) => void;
}) {
  const [hoveredName, setHoveredName] = useState<string | null>(null);
  const srikarColor = getTeamColor("Srikar", isDark);
  const raviColor = getTeamColor("Ravi", isDark);

  const teams = useMemo(() => {
    const standings = computeStandings(yearActivities);
    const buildTeam = (teamName: string) => {
      const members = standings
        .filter((s) => s.team === teamName && s.effort > 0)
        .sort((a, b) => b.effort - a.effort);
      const total = members.reduce((sum, m) => sum + m.effort, 0);
      return {
        team: teamName,
        total,
        members: members.map((m) => ({
          name: m.name,
          team: m.team,
          effort: m.effort,
          sharePct: total > 0 ? (m.effort / total) * 100 : 0,
        })),
      };
    };
    return [buildTeam("Srikar"), buildTeam("Ravi")];
  }, [yearActivities]);

  const hoveredMember = useMemo(() => {
    if (!hoveredName) return null;
    for (const t of teams) {
      const found = t.members.find((m) => m.name === hoveredName);
      if (found) return found;
    }
    return null;
  }, [hoveredName, teams]);

  const srikarOpacities = isDark
    ? [1, 0.82, 0.66, 0.5, 0.36, 0.24]
    : [1, 0.8, 0.64, 0.48, 0.34, 0.22];

  return (
    <Card className="space-y-2.5 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="font-mono-num text-[10.5px] uppercase tracking-wider text-[var(--text-subtle)]">
          Team Breakdown
        </div>
        {!winProb.settled ? (
          <span
            className="font-mono-num rounded bg-[var(--surface-subtle)] px-2 py-0.5 text-[10px] text-[var(--text-muted)]"
            title={`Monte Carlo win probability (${winProb.daysRemaining}d remaining)`}
          >
            {winProb.probabilities[0]?.pct >= 99.5
              ? `Win prob: ${winProb.probabilities[0].team} >99%`
              : `Win prob: ${winProb.probabilities
                  .map((p) => `${p.team} ${p.pct.toFixed(0)}%`)
                  .join(" · ")}`}
          </span>
        ) : (
          <span className="font-mono-num text-[10.5px] text-[var(--text-subtle)]">
            Click a segment for profile
          </span>
        )}
      </div>

      <div className="space-y-3">
        {teams.map((t) => {
          const baseColor = t.team === "Srikar" ? srikarColor : raviColor;
          return (
            <div key={t.team} className="space-y-1">
              <div className="flex items-baseline justify-between text-xs tabular-nums">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text)]">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: baseColor }} />
                  Team {t.team}
                </span>
                <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                  {formatEffort(t.total)}
                </span>
              </div>
              <div className="flex h-6 w-full gap-[2px] overflow-hidden rounded-md bg-[var(--surface-subtle)]">
                {t.members.map((m, idx) => {
                  const isHovered = hoveredName === m.name;
                  const dimmed = hoveredName !== null && !isHovered;
                  return (
                    <button
                      key={m.name}
                      type="button"
                      onMouseEnter={() => setHoveredName(m.name)}
                      onMouseLeave={() => setHoveredName(null)}
                      onClick={() => onOpenAthlete(m.name)}
                      title={`${m.name}: ${formatEffort(m.effort)} (${m.sharePct.toFixed(1)}%)`}
                      style={{
                        width: `${m.sharePct}%`,
                        backgroundColor: baseColor,
                        opacity: dimmed ? 0.28 : (srikarOpacities[idx] ?? 0.2),
                      }}
                      className="flex h-full min-w-[4px] items-center justify-center overflow-hidden text-[10px] font-semibold text-white transition-opacity focus:outline-none"
                      aria-label={`${m.name} contributes ${m.sharePct.toFixed(1)}% of Team ${t.team}`}
                    >
                      {m.sharePct >= 17 && (
                        <span className="truncate px-1 drop-shadow-sm">{m.name}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="border-t border-[var(--border)] pt-2 text-[11px] tabular-nums text-[var(--text-muted)]">
        {hoveredMember ? (
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--text)]">
              {hoveredMember.name}
              <span className="ml-1.5 font-normal text-[var(--text-subtle)]">
                (Team {hoveredMember.team})
              </span>
            </span>
            <span className="font-mono-num text-[var(--text)]">
              {hoveredMember.sharePct.toFixed(1)}% · {formatEffort(hoveredMember.effort)}
            </span>
          </div>
        ) : (
          <span className="text-[var(--text-subtle)]">
            Hover a segment to see share
          </span>
        )}
      </div>
    </Card>
  );
});

export function SeasonView({
  yearActivities,
  year,
  todayStr,
  isDark,
  onOpenAthlete,
  onOpenMatchup,
}: SeasonViewProps) {
  const replayIndex = useMemo(
    () => computeDailyReplayIndex(yearActivities, year),
    [yearActivities, year],
  );
  const lastDayIdx = Math.max(0, replayIndex.dates.length - 1);

  const [replayDayIdx, setReplayDayIdx] = useState<number>(lastDayIdx);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [scrubbing, setScrubbing] = useState(false);
  const [leadMode, setLeadMode] = useState<"margin" | "totals">("margin");
  const [ladderMetric, setLadderMetric] = useState<LadderMetric>("effort");
  const [ladderScope, setLadderScope] = useState<LadderScope>("replay");

  const prevLastIdxRef = useRef(lastDayIdx);
  useEffect(() => {
    if (prevLastIdxRef.current !== lastDayIdx) {
      setReplayDayIdx(lastDayIdx);
      prevLastIdxRef.current = lastDayIdx;
    }
  }, [lastDayIdx]);

  // Smooth 60fps requestAnimationFrame daily replay engine
  useEffect(() => {
    if (!playing || lastDayIdx <= 0) return;
    let rafId = 0;
    let lastTs = performance.now();
    let acc = replayDayIdx;
    const daysPerSec = speed === 2 ? 84 : 42;

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      acc += dt * daysPerSec;
      const nextIdx = Math.min(lastDayIdx, Math.floor(acc));
      setReplayDayIdx((prev) => (prev === nextIdx ? prev : nextIdx));
      if (nextIdx >= lastDayIdx) {
        setPlaying(false);
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, speed, lastDayIdx]);

  const handleTogglePlay = useCallback(() => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (replayDayIdx >= lastDayIdx) {
      setReplayDayIdx(0);
    }
    setPlaying(true);
  }, [playing, replayDayIdx, lastDayIdx]);

  const handleScrubStart = useCallback(() => {
    setPlaying(false);
    setScrubbing(true);
  }, []);

  const handleScrubDay = useCallback((idx: number) => {
    setReplayDayIdx(idx);
  }, []);

  useEffect(() => {
    if (!scrubbing) return;
    const stop = () => setScrubbing(false);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, [scrubbing]);

  const srikarColor = getTeamColor("Srikar", isDark);
  const raviColor = getTeamColor("Ravi", isDark);

  const records = useMemo(() => computeSeasonRecords(yearActivities), [yearActivities]);
  const winProb = useMemo(
    () => runMonteCarloWinProb(yearActivities, todayStr),
    [yearActivities, todayStr],
  );

  const safeDayIdx = Math.max(0, Math.min(lastDayIdx, replayDayIdx));
  const frame = replayIndex.frames[safeDayIdx];
  const prev30Idx = Math.max(0, safeDayIdx - 30);
  const prevFrame = replayIndex.frames[prev30Idx];

  const sparkMap = useMemo(
    () => new Map(replayIndex.roster.map((r) => [r.name, r.monthlySpark])),
    [replayIndex.roster],
  );

  const prevRankMap = useMemo(() => {
    const m = new Map<string, number>();
    if (!prevFrame) return m;
    for (const a of prevFrame.athletes) m.set(a.name, a.rank);
    return m;
  }, [prevFrame]);

  // Ladder data — always contains full canonical roster for smooth FLIP transitions
  const ladderMap = useMemo(() => {
    let base: DailyReplayAthlete[];
    if (ladderScope === "replay" && frame) {
      base = frame.athletes;
    } else if (ladderScope === "month" && frame) {
      const mActs = yearActivities.filter((a) => a.monthNum === frame.monthNum);
      const mStand = computeStandings(mActs);
      const byName = new Map(mStand.map((s) => [s.name, s]));
      base = replayIndex.roster.map((r) => {
        const s = byName.get(r.name);
        return {
          name: r.name,
          team: r.team,
          effort: s?.effort ?? 0,
          distanceKm: s?.distanceKm ?? 0,
          elevationM: s?.elevationM ?? 0,
          sessions: s?.sessions ?? 0,
          rank: 0,
        };
      });
    } else {
      const endDate = frame?.dateStr ?? COMPETITION_END;
      const cutoff = addDays(endDate, -29);
      const recentActs = yearActivities.filter(
        (a) => a.dateStr >= cutoff && a.dateStr <= endDate,
      );
      const rStand = computeStandings(recentActs);
      const byName = new Map(rStand.map((s) => [s.name, s]));
      base = replayIndex.roster.map((r) => {
        const s = byName.get(r.name);
        return {
          name: r.name,
          team: r.team,
          effort: s?.effort ?? 0,
          distanceKm: s?.distanceKm ?? 0,
          elevationM: s?.elevationM ?? 0,
          sessions: s?.sessions ?? 0,
          rank: 0,
        };
      });
    }

    const sorted = [...base].sort(
      (a, b) =>
        b[ladderMetric] - a[ladderMetric] ||
        b.effort - a.effort ||
        a.name.localeCompare(b.name),
    );
    const maxVal = Math.max(...sorted.map((r) => r[ladderMetric]), 1);
    const byName = new Map<string, { row: DailyReplayAthlete; rankIdx: number }>();
    sorted.forEach((row, rankIdx) => {
      byName.set(row.name, { row: { ...row, rank: rankIdx + 1 }, rankIdx });
    });
    return { byName, maxVal };
  }, [ladderScope, ladderMetric, frame, yearActivities, replayIndex.roster]);

  // Goal telemetry
  const goalStats = useMemo(() => {
    const totalDist = yearActivities.reduce((s, a) => s + a.distanceKm, 0);
    const effectiveEnd = todayStr < COMPETITION_END ? todayStr : COMPETITION_END;
    const totalDays = daysBetween(COMPETITION_START, COMPETITION_END) + 1;
    const elapsed = Math.max(1, daysBetween(COMPETITION_START, effectiveEnd) + 1);
    const dailyRate = totalDist / elapsed;
    const projected = dailyRate * totalDays;
    return {
      totalDist,
      pct: (totalDist / GROUP_DISTANCE_GOAL) * 100,
      remaining: Math.max(0, GROUP_DISTANCE_GOAL - totalDist),
      dailyRate,
      projected,
    };
  }, [yearActivities, todayStr]);

  const srikarPts = frame?.srikarEffort ?? 0;
  const raviPts = frame?.raviEffort ?? 0;
  const totalPts = srikarPts + raviPts;
  const srikarPct = totalPts > 0 ? (srikarPts / totalPts) * 100 : 50;
  const leadTeam = srikarPts >= raviPts ? "Srikar" : "Ravi";
  const leadDiff = Math.abs(srikarPts - raviPts);
  const activeMonth = frame?.monthNum ?? 12;
  const sliderPct = lastDayIdx > 0 ? (safeDayIdx / lastDayIdx) * 100 : 100;
  const monthsElapsed = frame ? frame.monthNum : 12;

  const metricLabel = (row: DailyReplayAthlete): { primary: string; secondary: string } => {
    switch (ladderMetric) {
      case "distanceKm":
        return {
          primary: `${formatEffort(row.distanceKm)} km`,
          secondary: `${formatEffort(row.effort)} eff`,
        };
      case "elevationM":
        return {
          primary: `${Math.round(row.elevationM).toLocaleString("en-US")} m`,
          secondary: `${formatEffort(row.distanceKm, 0)} km`,
        };
      case "sessions":
        return {
          primary: `${row.sessions}`,
          secondary: `${formatEffort(row.effort)} eff`,
        };
      default:
        return {
          primary: formatEffort(row.effort),
          secondary: `${Math.round(row.distanceKm).toLocaleString("en-US")} km`,
        };
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Broadcast Scoreboard + Smooth 60fps Timeline Scrubber */}
      <section className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        <div className="p-5 sm:p-7">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="font-mono-num text-[11px] uppercase tracking-wider text-[var(--text-subtle)]">
              {year} Team Standings · Through {frame ? formatDateDisplay(frame.dateStr) : String(year)}
            </div>
            <div className="font-mono-num rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text)]">
              {leadTeam} +{formatEffort(leadDiff)} effort
            </div>
          </div>

          <div className="grid grid-cols-2 items-end gap-4 sm:gap-8">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: srikarColor }} />
                <span className="text-sm font-semibold text-[var(--text-muted)] sm:text-base">
                  Team Srikar
                </span>
              </div>
              <div className="mt-1 text-3xl font-bold tracking-tight tabular-nums text-[var(--text)] sm:text-5xl">
                {formatEffort(srikarPts)}
              </div>
              <div className="mt-1 text-xs tabular-nums text-[var(--text-subtle)]">
                {frame?.monthWinsSrikar ?? 0} of {monthsElapsed} {monthsElapsed === 1 ? "month" : "months"} led
              </div>
            </div>

            <div className="min-w-0 text-right">
              <div className="inline-flex items-center justify-end gap-2">
                <span className="text-sm font-semibold text-[var(--text-muted)] sm:text-base">
                  Team Ravi
                </span>
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: raviColor }} />
              </div>
              <div className="mt-1 text-3xl font-bold tracking-tight tabular-nums text-[var(--text)] sm:text-5xl">
                {formatEffort(raviPts)}
              </div>
              <div className="mt-1 text-xs tabular-nums text-[var(--text-subtle)]">
                {frame?.monthWinsRavi ?? 0} of {monthsElapsed} {monthsElapsed === 1 ? "month" : "months"} led
              </div>
            </div>
          </div>

          {/* 1:1 tug-of-war bar — zero transition lag while playing or scrubbing */}
          <div className="mt-5 flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
            <div
              className={`h-full ${playing || scrubbing ? "transition-none" : "transition-[width] duration-300"}`}
              style={{ width: `${srikarPct}%`, backgroundColor: srikarColor }}
            />
            <div
              className={`h-full ${playing || scrubbing ? "transition-none" : "transition-[width] duration-300"}`}
              style={{ width: `${100 - srikarPct}%`, backgroundColor: raviColor }}
            />
          </div>

          {/* Telemetry rail */}
          <div className="mt-5 grid grid-cols-2 gap-4 border-t border-[var(--border)] pt-4 sm:grid-cols-4">
            <div>
              <div className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
                Distance
              </div>
              <div className="mt-0.5 whitespace-nowrap text-lg font-semibold tabular-nums text-[var(--text)]">
                {Math.round(frame?.distanceKm ?? 0).toLocaleString("en-US")} km
              </div>
            </div>
            <div>
              <div className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
                Moving Time
              </div>
              <div className="mt-0.5 whitespace-nowrap text-lg font-semibold tabular-nums text-[var(--text)]">
                {formatDuration(frame?.timeMin ?? 0)}
              </div>
            </div>
            <div>
              <div className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
                Elevation
              </div>
              <div className="mt-0.5 whitespace-nowrap text-lg font-semibold tabular-nums text-[var(--text)]">
                {Math.round(frame?.elevationM ?? 0).toLocaleString("en-US")} m
              </div>
            </div>
            <div>
              <div className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)]">
                Sessions
              </div>
              <div className="mt-0.5 whitespace-nowrap text-lg font-semibold tabular-nums text-[var(--text)]">
                {(frame?.sessions ?? 0).toLocaleString("en-US")}
              </div>
            </div>
          </div>
        </div>

        {/* Continuous Timeline Scrubber + Month Quick-Jumps */}
        <div className="space-y-2 border-t border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleTogglePlay}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-[11px] font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-hover)]"
              aria-label={playing ? "Pause season replay" : "Play season replay"}
            >
              {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              <span>{playing ? "Pause" : "Replay"}</span>
            </button>

            <button
              type="button"
              onClick={() => setSpeed((s) => (s === 1 ? 2 : 1))}
              className="font-mono-num inline-flex h-7 shrink-0 items-center rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-[10.5px] font-medium text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)]"
              title="Toggle playback speed"
              aria-label={`Playback speed ${speed}x`}
            >
              {speed}x
            </button>

            {/* Range track with live fill bar */}
            <div className="relative flex h-5 flex-1 items-center">
              <div className="pointer-events-none h-1 w-full overflow-hidden rounded-full bg-[var(--border-strong)]">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${sliderPct}%`,
                    backgroundColor: leadTeam === "Srikar" ? srikarColor : raviColor,
                  }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={lastDayIdx}
                value={safeDayIdx}
                onPointerDown={handleScrubStart}
                onChange={(e) => {
                  setPlaying(false);
                  setReplayDayIdx(Number(e.target.value));
                }}
                aria-label="Scrub season timeline day by day"
                className="replay-slider absolute inset-0 h-5 w-full"
              />
            </div>

            {safeDayIdx < lastDayIdx && (
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  setReplayDayIdx(lastDayIdx);
                }}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-[10.5px] font-medium text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)]"
                title="Jump to latest date"
                aria-label="Reset to latest date"
              >
                <RotateCcw className="h-3 w-3" />
                <span className="hidden sm:inline">Latest</span>
              </button>
            )}
          </div>

          <div className="no-scrollbar flex items-center justify-between gap-1 overflow-x-auto pl-0 sm:pl-[104px]">
            {replayIndex.monthEndIndices.map((m) => {
              const active = m.monthNum === activeMonth && safeDayIdx === m.dayIdx;
              const current = m.monthNum === activeMonth;
              return (
                <button
                  key={m.label}
                  type="button"
                  onClick={() => {
                    setPlaying(false);
                    setReplayDayIdx(m.dayIdx);
                  }}
                  className={`font-mono-num shrink-0 rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                    active
                      ? "bg-[var(--text)] text-[var(--bg)]"
                      : current
                        ? "bg-[var(--surface)] text-[var(--text)]"
                        : m.monthNum < activeMonth
                          ? "text-[var(--text-muted)] hover:text-[var(--text)]"
                          : "text-[var(--text-subtle)] hover:text-[var(--text)]"
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 2. The Season Swing — Native Interactive SVG with Pointer Scrubbing */}
      <Card>
        <div className="mb-2 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-baseline gap-x-2.5">
              <h2 className="text-sm font-semibold text-[var(--text)]">Effort Race</h2>
              <span className="text-[11px] text-[var(--text-subtle)]">
                Drag to scrub
              </span>
            </div>
            <SegmentedControl
              value={leadMode}
              onChange={setLeadMode}
              options={[
                { value: "margin", label: "Lead Margin" },
                { value: "totals", label: "Cumulative" },
              ]}
            />
          </div>
          <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs tabular-nums text-[var(--text-muted)]">
            {replayIndex.peakRaviLead && (
              <span>
                Peak Ravi lead:{" "}
                <strong className="text-[var(--text)]">
                  +{formatEffort(replayIndex.peakRaviLead.margin)}
                </strong>{" "}
                ({formatDateDisplay(replayIndex.peakRaviLead.dateStr)})
              </span>
            )}
            {replayIndex.crossoverIdx !== null && (
              <span>
                Flipped:{" "}
                <strong className="text-[var(--text)]">
                  {formatDateDisplay(replayIndex.dates[replayIndex.crossoverIdx])}
                </strong>
              </span>
            )}
            {replayIndex.peakSrikarLead && (
              <span>
                Peak Srikar lead:{" "}
                <strong className="text-[var(--text)]">
                  +{formatEffort(replayIndex.peakSrikarLead.margin)}
                </strong>
              </span>
            )}
          </p>
        </div>
        <SeasonSwingChart
          replayIndex={replayIndex}
          playDayIdx={safeDayIdx}
          mode={leadMode}
          isDark={isDark}
          onScrubStart={handleScrubStart}
          onScrubDay={handleScrubDay}
        />
      </Card>

      {/* 3. FLIP-Animated Ladder + Balanced Right Column (Zero Whitespace) */}
      <div className="grid items-start gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <h2 className="text-sm font-semibold text-[var(--text)]">Individual Standings</h2>
              <p className="mt-0.5 text-[11px] text-[var(--text-subtle)]">
                {ladderScope === "replay"
                  ? "Rank change vs 30 days ago · Click a row for profile"
                  : "Click a row for profile"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl
                value={ladderScope}
                onChange={setLadderScope}
                options={[
                  {
                    value: "replay",
                    label:
                      safeDayIdx === lastDayIdx
                        ? "Year"
                        : frame
                          ? formatDateDisplay(frame.dateStr).replace(/, \d{4}$/, "")
                          : "Year",
                  },
                  {
                    value: "month",
                    label: frame
                      ? replayIndex.monthStartIndices.find((m) => m.monthNum === frame.monthNum)?.label ?? "Mo"
                      : "Mo",
                  },
                  { value: "30d", label: "30d" },
                ]}
              />
              <Select
                ariaLabel="Rank metric"
                value={ladderMetric}
                onChange={(v) => setLadderMetric(v as LadderMetric)}
                options={[
                  { value: "effort", label: "Effort" },
                  { value: "distanceKm", label: "Distance" },
                  { value: "elevationM", label: "Elevation" },
                  { value: "sessions", label: "Sessions" },
                ]}
              />
            </div>
          </div>

          <div
            className="relative"
            style={{ height: `${replayIndex.roster.length * ROW_H}px` }}
          >
            {replayIndex.roster.map((rosterEntry) => {
              const info = ladderMap.byName.get(rosterEntry.name);
              if (!info) return null;
              const { row, rankIdx } = info;
              const color = getTeamColor(row.team, isDark);
              const pct = row[ladderMetric] > 0 ? Math.max(2, (row[ladderMetric] / ladderMap.maxVal) * 100) : 0;
              const { primary, secondary } = metricLabel(row);

              const showDelta = ladderScope === "replay" && ladderMetric === "effort" && safeDayIdx >= 30;
              const prevRank = prevRankMap.get(row.name);
              const rankDelta = showDelta && prevRank !== undefined ? prevRank - row.rank : 0;

              return (
                <button
                  key={row.name}
                  type="button"
                  onClick={() => onOpenAthlete(row.name)}
                  style={{
                    height: `${ROW_H}px`,
                    transform: `translateY(${rankIdx * ROW_H}px)`,
                  }}
                  className={`group absolute inset-x-0 top-0 grid w-full grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-3 border-b border-[var(--border)] px-1.5 text-left transition-transform hover:bg-[var(--surface-subtle)] sm:grid-cols-[48px_92px_minmax(0,1fr)_72px_92px] ${
                    playing ? "duration-150 ease-linear" : "duration-300 ease-out"
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-mono-num text-[11px]">
                    <span className="text-[var(--text-subtle)]">
                      {String(row.rank).padStart(2, "0")}
                    </span>
                    {rankDelta > 0 && (
                      <span className="text-[9.5px] font-semibold text-emerald-500">
                        +{rankDelta}
                      </span>
                    )}
                    {rankDelta < 0 && (
                      <span className="text-[9.5px] font-semibold text-rose-500">
                        {rankDelta}
                      </span>
                    )}
                  </div>

                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-3.5 w-[3px] shrink-0 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                    <span className="truncate text-xs font-semibold text-[var(--text)] group-hover:underline">
                      {row.name}
                    </span>
                  </div>

                  <div className="hidden h-2 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)] sm:block">
                    <div
                      className={`h-full rounded-full ${
                        playing || scrubbing ? "transition-none" : "transition-[width] duration-300"
                      }`}
                      style={{ width: `${pct}%`, backgroundColor: color, opacity: 0.85 }}
                    />
                  </div>

                  <div className="hidden justify-center sm:flex">
                    <MiniSparkline
                      values={sparkMap.get(row.name) ?? []}
                      color={color}
                      activeMonth={activeMonth}
                    />
                  </div>

                  <div className="text-right tabular-nums">
                    <div className="text-xs font-semibold text-[var(--text)]">{primary}</div>
                    <div className="text-[10px] text-[var(--text-subtle)]">{secondary}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </Card>

        {/* Right column — 3 tight, high-signal cards balanced to ladder height */}
        <div className="flex flex-col gap-3.5 lg:col-span-5">
          {/* 10k Group Goal */}
          <Card className="space-y-2.5 p-4">
            <div className="flex items-baseline justify-between gap-2">
              <div className="font-mono-num text-[10.5px] uppercase tracking-wider text-[var(--text-subtle)]">
                Group Distance Goal
              </div>
              <span className="font-mono-num text-xs font-semibold text-[var(--text)]">
                {goalStats.pct.toFixed(1)}%
              </span>
            </div>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-2xl font-bold tracking-tight tabular-nums text-[var(--text)]">
                {Math.round(goalStats.totalDist).toLocaleString("en-US")} km
              </span>
              <span className="text-xs tabular-nums text-[var(--text-muted)]">
                / {GROUP_DISTANCE_GOAL.toLocaleString("en-US")} km
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.min(100, goalStats.pct)}%`,
                  backgroundColor: isDark ? "#38bdf8" : "#0284c7",
                }}
              />
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
              <div>
                <div className="text-[var(--text-subtle)]">Daily avg</div>
                <div className="font-semibold text-[var(--text)]">{goalStats.dailyRate.toFixed(1)} km</div>
              </div>
              <div>
                <div className="text-[var(--text-subtle)]">Projected</div>
                <div className="font-semibold text-[var(--text)]">
                  {Math.round(goalStats.projected).toLocaleString("en-US")} km
                </div>
              </div>
              <div>
                <div className="text-[var(--text-subtle)]">Remaining</div>
                <div className="font-semibold text-[var(--text)]">
                  {Math.round(goalStats.remaining).toLocaleString("en-US")} km
                </div>
              </div>
            </div>
          </Card>

          {/* Team Roster Share */}
          <TeamRosterShareCard
            yearActivities={yearActivities}
            winProb={winProb}
            isDark={isDark}
            onOpenAthlete={onOpenAthlete}
          />

          {/* Season Records — compact 2x3 grid */}
          <Card className="space-y-2.5 p-4">
            <div className="font-mono-num text-[10.5px] uppercase tracking-wider text-[var(--text-subtle)]">
              Season Records
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {records.biggestSession && (
                <button
                  type="button"
                  onClick={() => onOpenAthlete(records.biggestSession!.name)}
                  className="group rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 text-left transition-colors hover:border-[var(--border-strong)]"
                >
                  <div className="flex items-center justify-between text-[10.5px] text-[var(--text-subtle)]">
                    <span>Highest Effort</span>
                    <ArrowUpRight className="h-3 w-3 opacity-70" />
                  </div>
                  <div className="mt-1 font-mono-num text-base font-bold text-[var(--text)]">
                    {formatEffort(records.biggestSession.effort)} eff
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)] group-hover:text-[var(--text)]">
                    {records.biggestSession.name} · {records.biggestSession.distanceKm.toFixed(1)} km {records.biggestSession.type}
                  </div>
                </button>
              )}

              {records.longestNonRun && (
                <button
                  type="button"
                  onClick={() => onOpenAthlete(records.longestNonRun!.name)}
                  className="group rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 text-left transition-colors hover:border-[var(--border-strong)]"
                >
                  <div className="flex items-center justify-between text-[10.5px] text-[var(--text-subtle)]">
                    <span>Longest {records.longestNonRun.type}</span>
                    <ArrowUpRight className="h-3 w-3 opacity-70" />
                  </div>
                  <div className="mt-1 font-mono-num text-base font-bold text-[var(--text)]">
                    {Math.round(records.longestNonRun.distanceKm)} km
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)] group-hover:text-[var(--text)]">
                    {records.longestNonRun.name} · {formatDateDisplay(records.longestNonRun.dateStr)}
                  </div>
                </button>
              )}

              {records.biggestClimb && (
                <button
                  type="button"
                  onClick={() => onOpenAthlete(records.biggestClimb!.name)}
                  className="group rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 text-left transition-colors hover:border-[var(--border-strong)]"
                >
                  <div className="flex items-center justify-between text-[10.5px] text-[var(--text-subtle)]">
                    <span>Most Elevation</span>
                    <ArrowUpRight className="h-3 w-3 opacity-70" />
                  </div>
                  <div className="mt-1 font-mono-num text-base font-bold text-[var(--text)]">
                    {Math.round(records.biggestClimb.elevationM).toLocaleString("en-US")} m
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)] group-hover:text-[var(--text)]">
                    {records.biggestClimb.name} · {records.biggestClimb.type}
                  </div>
                </button>
              )}

              {records.mostSessions && (
                <button
                  type="button"
                  onClick={() => onOpenAthlete(records.mostSessions!.name)}
                  className="group rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 text-left transition-colors hover:border-[var(--border-strong)]"
                >
                  <div className="flex items-center justify-between text-[10.5px] text-[var(--text-subtle)]">
                    <span>Most Sessions</span>
                    <ArrowUpRight className="h-3 w-3 opacity-70" />
                  </div>
                  <div className="mt-1 font-mono-num text-base font-bold text-[var(--text)]">
                    {records.mostSessions.sessions}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)] group-hover:text-[var(--text)]">
                    {records.mostSessions.name} · Team {records.mostSessions.team}
                  </div>
                </button>
              )}

              {records.longestDayStreak && (
                <button
                  type="button"
                  onClick={() => onOpenAthlete(records.longestDayStreak!.name)}
                  className="group rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 text-left transition-colors hover:border-[var(--border-strong)]"
                >
                  <div className="flex items-center justify-between text-[10.5px] text-[var(--text-subtle)]">
                    <span>Longest Streak</span>
                    <ArrowUpRight className="h-3 w-3 opacity-70" />
                  </div>
                  <div className="mt-1 font-mono-num text-base font-bold text-[var(--text)]">
                    {records.longestDayStreak.days} days
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)] group-hover:text-[var(--text)]">
                    {records.longestDayStreak.name} · Team {records.longestDayStreak.team}
                  </div>
                </button>
              )}

              {records.closestRivalry && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenMatchup(records.closestRivalry!.a1.name, records.closestRivalry!.a2.name)
                  }
                  className="group rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 text-left transition-colors hover:border-[var(--border-strong)]"
                >
                  <div className="flex items-center justify-between text-[10.5px] text-[var(--text-subtle)]">
                    <span>Closest Finish</span>
                    <ArrowUpRight className="h-3 w-3 opacity-70" />
                  </div>
                  <div className="mt-1 font-mono-num text-base font-bold text-[var(--text)]">
                    {formatEffort(records.closestRivalry.gap)} gap
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)] group-hover:text-[var(--text)]">
                    {records.closestRivalry.a1.name} vs {records.closestRivalry.a2.name}
                  </div>
                </button>
              )}
            </div>
          </Card>
        </div>
      </div>

      {/* 4. Full-Width Activity Matrix (Balance duel + Click-to-Inspect Day) */}
      <ActivityMatrix
        yearActivities={yearActivities}
        todayStr={todayStr}
        isDark={isDark}
        onOpenAthlete={onOpenAthlete}
      />

      {/* 5. Balanced 2-Column Session Landscape + Weekly Team Rhythm */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-6">
          <SessionLandscape
            yearActivities={yearActivities}
            isDark={isDark}
            onOpenAthlete={onOpenAthlete}
          />
        </div>
        <div className="min-w-0 lg:col-span-6">
          <WeeklyRhythmCard yearActivities={yearActivities} isDark={isDark} />
        </div>
      </div>
    </div>
  );
}
