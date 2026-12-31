import { memo, useMemo, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type * as echarts from "echarts";
import { ActivityMatrix } from "../components/ActivityMatrix";
import { EChart, chartThemeColors } from "../components/EChart";
import { SeasonSwingChart } from "../components/SeasonSwingChart";
import { SessionLandscape } from "../components/SessionLandscape";
import { Card, EmptyState, SegmentedControl, Select } from "../components/ui";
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
import {
  type SeasonConfig,
  getTeamColor,
  getTeamLabel,
  getTeamShortLabel,
  isTeamSeason,
} from "../lib/seasons";

interface SeasonViewProps {
  yearActivities: Activity[];
  season: SeasonConfig;
  todayStr: string;
  isDark: boolean;
  me?: string | null;
  onOpenAthlete: (athlete: string) => void;
  onOpenMatchup: (a1: string, a2: string) => void;
}

type LadderMetric = "effort" | "distanceKm" | "elevationM" | "sessions";
type LadderScope = "year" | "month" | "30d";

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
  season,
  isDark,
}: {
  yearActivities: Activity[];
  season: SeasonConfig;
  isDark: boolean;
}) {
  const [metric, setMetric] = useState<"effort" | "sessions">("effort");
  const tc = chartThemeColors(isDark);
  const hasTeams = isTeamSeason(season);

  const breakdown = useMemo(
    () => computeWeeklyTeamBreakdown(yearActivities, season),
    [yearActivities, season],
  );
  const activeDaysCount = useMemo(
    () => new Set(yearActivities.map((a) => a.dateStr)).size,
    [yearActivities],
  );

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
          if (!hasTeams) {
            const val =
              metric === "effort"
                ? `${formatEffort(row.totalEffort)} effort`
                : `${row.totalSessions} ${row.totalSessions === 1 ? "session" : "sessions"}`;
            return `<strong>${row.day}</strong><br/>${val}`;
          }
          const lines = season.teams.map((t) =>
            metric === "effort"
              ? `${t.shortLabel}: ${formatEffort(row.effortByTeam[t.id] ?? 0)}`
              : `${t.shortLabel}: ${row.sessionsByTeam[t.id] ?? 0}`,
          );
          const tot = metric === "effort" ? formatEffort(row.totalEffort) : String(row.totalSessions);
          return `<strong>${row.day}</strong><br/>${lines.join("<br/>")}<br/>Total: <strong>${tot}</strong>`;
        },
      },
      legend: {
        show: hasTeams,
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
      series: season.teams.map((team, idx) => {
        const isTop = idx === season.teams.length - 1;
        return {
          name: team.shortLabel,
          type: "bar" as const,
          stack: "wk",
          barMaxWidth: 32,
          itemStyle: {
            color: getTeamColor(team.id, isDark, season),
            ...(isTop ? { borderRadius: [4, 4, 0, 0] } : {}),
          },
          ...(isTop
            ? {
                label: {
                  show: true,
                  position: "top" as const,
                  color: tc.muted,
                  fontSize: 9.5,
                  formatter: (p: unknown) => {
                    const t = totals[(p as { dataIndex: number }).dataIndex] ?? 0;
                    return String(Math.round(t));
                  },
                },
              }
            : {}),
          data: breakdown.days.map((d) =>
            metric === "effort"
              ? Number((d.effortByTeam[team.id] ?? 0).toFixed(1))
              : (d.sessionsByTeam[team.id] ?? 0),
          ),
        };
      }),
    };
  }, [breakdown, metric, tc, isDark, season, hasTeams]);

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
        {hasTeams ? (
          <div>
            <div className="text-[10.5px] text-[var(--text-subtle)]">Weekend lead</div>
            <div className="font-semibold text-[var(--text)]">
              {getTeamShortLabel(breakdown.weekendLeader.team, season)} +
              {Math.round(breakdown.weekendLeader.margin)}
            </div>
          </div>
        ) : (
          <div>
            <div className="text-[10.5px] text-[var(--text-subtle)]">Active days</div>
            <div className="font-semibold text-[var(--text)]">{activeDaysCount}</div>
          </div>
        )}
      </div>
    </Card>
  );
});

const TeamRosterShareCard = memo(function TeamRosterShareCard({
  yearActivities,
  season,
  winProb,
  me,
  isDark,
  onOpenAthlete,
}: {
  yearActivities: Activity[];
  season: SeasonConfig;
  winProb: ReturnType<typeof runMonteCarloWinProb>;
  me: string | null;
  isDark: boolean;
  onOpenAthlete: (athlete: string) => void;
}) {
  const [hoveredName, setHoveredName] = useState<string | null>(null);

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
    return season.teams.map((t) => buildTeam(t.id));
  }, [yearActivities, season.teams]);

  const hoveredMember = useMemo(() => {
    if (!hoveredName) return null;
    for (const t of teams) {
      const found = t.members.find((m) => m.name === hoveredName);
      if (found) return found;
    }
    return null;
  }, [hoveredName, teams]);

  const myMember = useMemo(() => {
    if (!me) return null;
    for (const t of teams) {
      const found = t.members.find((m) => m.name === me);
      if (found) return found;
    }
    return null;
  }, [me, teams]);

  const segmentOpacities = isDark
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
              ? `Win prob: ${getTeamShortLabel(winProb.probabilities[0].team, season)} >99%`
              : `Win prob: ${winProb.probabilities
                  .map((p) => `${getTeamShortLabel(p.team, season)} ${p.pct.toFixed(0)}%`)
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
          const baseColor = getTeamColor(t.team, isDark, season);
          const teamLabel = getTeamLabel(t.team, season);
          return (
            <div key={t.team} className="space-y-1">
              <div className="flex items-baseline justify-between text-xs tabular-nums">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text)]">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: baseColor }} />
                  {teamLabel}
                </span>
                <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                  {formatEffort(t.total)}
                </span>
              </div>
              <div className="flex h-6 w-full gap-[2px] overflow-hidden rounded-md bg-[var(--surface-subtle)]">
                {t.members.map((m, idx) => {
                  const isHovered = hoveredName === m.name;
                  const isMe = Boolean(me && m.name === me);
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
                        opacity: dimmed ? 0.28 : (segmentOpacities[idx] ?? 0.2),
                      }}
                      className={`flex h-full min-w-[4px] items-center justify-center overflow-hidden text-[10px] font-semibold text-white transition-opacity focus:outline-none ${
                        isMe ? "ring-2 ring-inset ring-white/85" : ""
                      }`}
                      aria-label={`${m.name} contributes ${m.sharePct.toFixed(1)}% of ${teamLabel}`}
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
                ({getTeamLabel(hoveredMember.team, season)})
              </span>
            </span>
            <span className="font-mono-num text-[var(--text)]">
              {hoveredMember.sharePct.toFixed(1)}% · {formatEffort(hoveredMember.effort)}
            </span>
          </div>
        ) : myMember ? (
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--text)]">
              Your share: {myMember.name}
            </span>
            <span className="font-mono-num text-[var(--text)]">
              {myMember.sharePct.toFixed(1)}% · {formatEffort(myMember.effort)} eff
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
  season,
  todayStr,
  isDark,
  me = null,
  onOpenAthlete,
  onOpenMatchup,
}: SeasonViewProps) {
  const year = season.year;
  const hasTeams = isTeamSeason(season);
  const teamAId = season.teams[0]?.id ?? "";
  const teamBId = season.teams[1]?.id ?? "";
  const teamALabel = teamAId ? getTeamLabel(teamAId, season) : "Team A";
  const teamBLabel = teamBId ? getTeamLabel(teamBId, season) : "Team B";
  const teamAShort = teamAId ? getTeamShortLabel(teamAId, season) : "Team A";
  const teamBShort = teamBId ? getTeamShortLabel(teamBId, season) : "Team B";

  const replayIndex = useMemo(
    () => computeDailyReplayIndex(yearActivities, season),
    [yearActivities, season],
  );
  const lastDayIdx = Math.max(0, replayIndex.dates.length - 1);

  const [leadMode, setLeadMode] = useState<"margin" | "totals">("margin");
  const [ladderMetric, setLadderMetric] = useState<LadderMetric>("effort");
  const [ladderScope, setLadderScope] = useState<LadderScope>("year");

  const teamAColor = teamAId ? getTeamColor(teamAId, isDark, season) : isDark ? "#F97316" : "#EA580C";
  const teamBColor = teamBId ? getTeamColor(teamBId, isDark, season) : isDark ? "#3B82F6" : "#2563EB";

  const records = useMemo(() => computeSeasonRecords(yearActivities), [yearActivities]);
  const winProb = useMemo(
    () => runMonteCarloWinProb(yearActivities, todayStr, season),
    [yearActivities, todayStr, season],
  );

  const safeDayIdx = lastDayIdx;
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
    if (ladderScope === "year" && frame) {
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
      const endDate = frame?.dateStr ?? season.end;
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
    const effectiveEnd = todayStr < season.end ? todayStr : season.end;
    const totalDays = daysBetween(season.start, season.end) + 1;
    const elapsed = Math.max(1, daysBetween(season.start, effectiveEnd) + 1);
    const dailyRate = totalDist / elapsed;
    const projected = dailyRate * totalDays;
    return {
      totalDist,
      pct: (totalDist / season.groupDistanceGoal) * 100,
      remaining: Math.max(0, season.groupDistanceGoal - totalDist),
      dailyRate,
      projected,
    };
  }, [yearActivities, todayStr, season]);

  if (yearActivities.length === 0) {
    return <EmptyState message={`No activities logged yet for ${year}.`} />;
  }

  const teamAPts = frame?.teamEffort[teamAId] ?? 0;
  const teamBPts = frame?.teamEffort[teamBId] ?? 0;
  const totalPts = teamAPts + teamBPts;
  const teamAPct = totalPts > 0 ? (teamAPts / totalPts) * 100 : 50;
  const leadTeamLabel = teamAPts >= teamBPts ? teamAShort : teamBShort;
  const leadDiff = Math.abs(teamAPts - teamBPts);
  const activeMonth = frame?.monthNum ?? 12;
  const monthsElapsed = frame ? frame.monthNum : 12;
  const peakALead = teamAId ? replayIndex.peakLeadByTeam[teamAId] ?? null : null;
  const peakBLead = teamBId ? replayIndex.peakLeadByTeam[teamBId] ?? null : null;
  const totalGroupEffort = frame
    ? frame.athletes.reduce((sum, a) => sum + a.effort, 0)
    : yearActivities.reduce((sum, a) => sum + a.effort, 0);
  const activeAthleteCount = frame
    ? frame.athletes.filter((a) => a.sessions > 0).length
    : new Set(yearActivities.map((a) => a.name)).size;
  const leaderAthlete = frame?.athletes[0] ?? null;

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
      {/* 1. Season Scoreboard */}
      <section className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        <div className="p-5 sm:p-7">
          {hasTeams ? (
            <>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div className="font-mono-num text-[11px] uppercase tracking-wider text-[var(--text-subtle)]">
                  {year} Team Standings · Through {frame ? formatDateDisplay(frame.dateStr) : String(year)}
                </div>
                <div className="font-mono-num rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text)]">
                  {leadTeamLabel} +{formatEffort(leadDiff)} effort
                </div>
              </div>

              <div className="grid grid-cols-2 items-end gap-4 sm:gap-8">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: teamAColor }} />
                    <span className="text-sm font-semibold text-[var(--text-muted)] sm:text-base">
                      {teamALabel}
                    </span>
                  </div>
                  <div className="mt-1 text-3xl font-bold tracking-tight tabular-nums text-[var(--text)] sm:text-5xl">
                    {formatEffort(teamAPts)}
                  </div>
                  <div className="mt-1 text-xs tabular-nums text-[var(--text-subtle)]">
                    {frame?.monthWinsByTeam[teamAId] ?? 0} of {monthsElapsed} {monthsElapsed === 1 ? "month" : "months"} led
                  </div>
                </div>

                <div className="min-w-0 text-right">
                  <div className="inline-flex items-center justify-end gap-2">
                    <span className="text-sm font-semibold text-[var(--text-muted)] sm:text-base">
                      {teamBLabel}
                    </span>
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: teamBColor }} />
                  </div>
                  <div className="mt-1 text-3xl font-bold tracking-tight tabular-nums text-[var(--text)] sm:text-5xl">
                    {formatEffort(teamBPts)}
                  </div>
                  <div className="mt-1 text-xs tabular-nums text-[var(--text-subtle)]">
                    {frame?.monthWinsByTeam[teamBId] ?? 0} of {monthsElapsed} {monthsElapsed === 1 ? "month" : "months"} led
                  </div>
                </div>
              </div>

              {/* 1:1 tug-of-war bar */}
              <div className="mt-5 flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                <div
                  className="h-full transition-[width] duration-300"
                  style={{ width: `${teamAPct}%`, backgroundColor: teamAColor }}
                />
                <div
                  className="h-full transition-[width] duration-300"
                  style={{ width: `${100 - teamAPct}%`, backgroundColor: teamBColor }}
                />
              </div>
            </>
          ) : (
            <>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div className="font-mono-num text-[11px] uppercase tracking-wider text-[var(--text-subtle)]">
                  {year} Individual Standings · Through {frame ? formatDateDisplay(frame.dateStr) : String(year)}
                </div>
                {leaderAthlete && (
                  <div className="font-mono-num rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text)]">
                    #1 {leaderAthlete.name} · {formatEffort(leaderAthlete.effort)}
                  </div>
                )}
              </div>

              <div className="min-w-0">
                <div className="text-3xl font-bold tracking-tight tabular-nums text-[var(--text)] sm:text-5xl">
                  {formatEffort(totalGroupEffort)}
                </div>
                <div className="mt-1.5 text-xs tabular-nums text-[var(--text-subtle)]">
                  {activeAthleteCount} active {activeAthleteCount === 1 ? "athlete" : "athletes"} · Pre-draft individual leaderboard
                </div>
              </div>
            </>
          )}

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
      </section>

      {/* 2. The Season Swing — Native Interactive SVG */}
      {hasTeams && (
        <Card>
          <div className="mb-2 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <h2 className="text-sm font-semibold text-[var(--text)]">Effort Race</h2>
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
              {peakBLead && (
                <span>
                  Peak {teamBShort} lead:{" "}
                  <strong className="text-[var(--text)]">
                    +{formatEffort(peakBLead.margin)}
                  </strong>{" "}
                  ({formatDateDisplay(peakBLead.dateStr)})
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
              {peakALead && (
                <span>
                  Peak {teamAShort} lead:{" "}
                  <strong className="text-[var(--text)]">
                    +{formatEffort(peakALead.margin)}
                  </strong>
                </span>
              )}
            </p>
          </div>
          <SeasonSwingChart
            replayIndex={replayIndex}
            season={season}
            playDayIdx={safeDayIdx}
            mode={leadMode}
            isDark={isDark}
          />
        </Card>
      )}

      {/* 3. FLIP-Animated Ladder + Balanced Right Column (Zero Whitespace) */}
      <div className="grid items-start gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <h2 className="text-sm font-semibold text-[var(--text)]">Individual Standings</h2>
              <p className="mt-0.5 text-[11px] text-[var(--text-subtle)]">
                {ladderScope === "year"
                  ? "Rank change vs 30 days ago · Click a row for profile"
                  : "Click a row for profile"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl
                value={ladderScope}
                onChange={setLadderScope}
                options={[
                  { value: "year", label: "Year" },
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
              const color = getTeamColor(row.team, isDark, season);
              const pct = row[ladderMetric] > 0 ? Math.max(2, (row[ladderMetric] / ladderMap.maxVal) * 100) : 0;
              const { primary, secondary } = metricLabel(row);

              const showDelta = ladderScope === "year" && ladderMetric === "effort" && safeDayIdx >= 30;
              const prevRank = prevRankMap.get(row.name);
              const rankDelta = showDelta && prevRank !== undefined ? prevRank - row.rank : 0;

              const isMe = Boolean(me && row.name === me);
              return (
                <button
                  key={row.name}
                  type="button"
                  onClick={() => onOpenAthlete(row.name)}
                  style={{
                    height: `${ROW_H}px`,
                    transform: `translateY(${rankIdx * ROW_H}px)`,
                  }}
                  className={`group absolute inset-x-0 top-0 grid w-full grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-3 border-b border-[var(--border)] px-1.5 text-left transition-transform duration-300 ease-out hover:bg-[var(--surface-subtle)] sm:grid-cols-[48px_118px_minmax(0,1fr)_72px_92px] ${
                    isMe ? "rounded-md bg-[var(--surface-subtle)]/90 ring-1 ring-inset ring-[var(--border-strong)]" : ""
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
                    {isMe && (
                      <span className="font-mono-num shrink-0 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-1 py-0.5 text-[9px] font-medium uppercase leading-none tracking-wider text-[var(--text-muted)]">
                        You
                      </span>
                    )}
                  </div>

                  <div className="hidden h-2 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)] sm:block">
                    <div
                      className="h-full rounded-full transition-[width] duration-300"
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
                / {season.groupDistanceGoal.toLocaleString("en-US")} km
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
          {hasTeams && (
            <TeamRosterShareCard
              yearActivities={yearActivities}
              season={season}
              winProb={winProb}
              me={me}
              isDark={isDark}
              onOpenAthlete={onOpenAthlete}
            />
          )}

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
                    {records.mostSessions.name}
                    {hasTeams ? ` · ${getTeamLabel(records.mostSessions.team, season)}` : ""}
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
                    {records.longestDayStreak.name}
                    {hasTeams ? ` · ${getTeamLabel(records.longestDayStreak.team, season)}` : ""}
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
        season={season}
        todayStr={todayStr}
        isDark={isDark}
        me={me}
        onOpenAthlete={onOpenAthlete}
      />

      {/* 5. Balanced 2-Column Session Landscape + Weekly Team Rhythm */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-6">
          <SessionLandscape
            yearActivities={yearActivities}
            season={season}
            isDark={isDark}
            me={me}
            onOpenAthlete={onOpenAthlete}
          />
        </div>
        <div className="min-w-0 lg:col-span-6">
          <WeeklyRhythmCard yearActivities={yearActivities} season={season} isDark={isDark} />
        </div>
      </div>
    </div>
  );
}
