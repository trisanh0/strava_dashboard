import { memo, useMemo, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type * as echarts from "echarts";
import { ActivityMatrix } from "../components/ActivityMatrix";
import { AthleteAvatar } from "../components/AthleteAvatar";
import { EChart, chartThemeColors } from "../components/EChart";
import { HeroLeadSparkline } from "../components/HeroLeadSparkline";
import { SeasonSwingChart } from "../components/SeasonSwingChart";
import { SessionLandscape } from "../components/SessionLandscape";
import { EmptyState, SegmentedControl, Select } from "../components/ui";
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
  onSelectActivity?: (activity: Activity) => void;
}

type LadderMetric = "effort" | "distanceKm" | "elevationM" | "sessions";
type LadderScope = "year" | "month" | "30d";

const ROW_H = 56;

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
  const w = 64;
  const h = 18;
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
      <circle cx={lastX} cy={lastY} r={2} fill={color} />
    </svg>
  );
}

const WeeklyRhythmPanel = memo(function WeeklyRhythmPanel({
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
          const tot =
            metric === "effort" ? formatEffort(row.totalEffort) : String(row.totalSessions);
          return `<strong>${row.day}</strong><br/>${lines.join("<br/>")}<br/>Total: <strong>${tot}</strong>`;
        },
      },
      legend: {
        show: hasTeams,
        top: 0,
        right: 0,
        icon: "rect",
        itemWidth: 8,
        itemHeight: 8,
        textStyle: { color: tc.muted, fontSize: 11 },
      },
      grid: { left: 6, right: 6, top: 28, bottom: 24, containLabel: true },
      xAxis: {
        type: "category",
        data: breakdown.days.map((d) => d.shortDay),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: tc.muted, fontSize: 11 },
      },
      yAxis: {
        type: "value",
        max: Math.ceil(maxVal * 1.18),
        splitLine: { lineStyle: { color: tc.grid } },
        axisLabel: { color: tc.muted, fontSize: 10 },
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
          },
          ...(isTop
            ? {
                label: {
                  show: true,
                  position: "top" as const,
                  color: tc.muted,
                  fontSize: 10,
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
    <div className="flex h-full flex-col justify-between gap-3 px-4 py-4 sm:px-6 sm:py-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">By Day of Week</h2>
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

      <div className="grid grid-cols-3 gap-2 border-t border-[var(--border)] pt-3 text-center text-xs tabular-nums">
        <div>
          <div className="text-[11px] text-[var(--text-subtle)]">Peak day</div>
          <div className="font-bold text-[var(--text)]">
            {breakdown.peakDay.shortDay} ({Math.round(breakdown.peakDay.totalEffort)})
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[var(--text-subtle)]">Weekend share</div>
          <div className="font-bold text-[var(--text)]">
            {breakdown.weekendEffortPct.toFixed(1)}%
          </div>
        </div>
        {hasTeams ? (
          <div>
            <div className="text-[11px] text-[var(--text-subtle)]">Weekend lead</div>
            <div className="font-bold text-[var(--text)]">
              {getTeamShortLabel(breakdown.weekendLeader.team, season)} +
              {Math.round(breakdown.weekendLeader.margin)}
            </div>
          </div>
        ) : (
          <div>
            <div className="text-[11px] text-[var(--text-subtle)]">Active days</div>
            <div className="font-bold text-[var(--text)]">{activeDaysCount}</div>
          </div>
        )}
      </div>
    </div>
  );
});

const TeamRosterSharePanel = memo(function TeamRosterSharePanel({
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
    return season.teams.map((t) => {
      const members = standings
        .filter((s) => s.team === t.id && s.effort > 0)
        .sort((a, b) => b.effort - a.effort);
      const total = members.reduce((sum, m) => sum + m.effort, 0);
      return {
        team: t.id,
        total,
        members: members.map((m) => ({
          name: m.name,
          team: m.team,
          effort: m.effort,
          sharePct: total > 0 ? (m.effort / total) * 100 : 0,
        })),
      };
    });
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
    <div className="space-y-3 px-4 py-4 sm:px-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold tracking-tight text-[var(--text)]">Team Breakdown</h3>
        {!winProb.settled && (
          <span
            className="rounded-[2px] border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-[var(--text-muted)]"
            title={`Monte Carlo win probability (${winProb.daysRemaining}d remaining)`}
          >
            {winProb.probabilities[0]?.pct >= 99.5
              ? `${getTeamShortLabel(winProb.probabilities[0].team, season)} >99%`
              : winProb.probabilities
                  .map((p) => `${getTeamShortLabel(p.team, season)} ${p.pct.toFixed(0)}%`)
                  .join(" · ")}
          </span>
        )}
      </div>

      <div className="space-y-2.5">
        {teams.map((t) => {
          const baseColor = getTeamColor(t.team, isDark, season);
          const teamLabel = getTeamLabel(t.team, season);
          return (
            <div key={t.team} className="space-y-1">
              <div className="flex items-baseline justify-between text-xs tabular-nums">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text)]">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: baseColor }} />
                  {teamLabel}
                </span>
                <span className="text-[11.5px] text-[var(--text-muted)]">
                  {formatEffort(t.total)}
                </span>
              </div>
              <div className="flex h-5 w-full gap-px overflow-hidden bg-[var(--surface-subtle)]">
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

      {(hoveredMember || myMember) && (
        <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] pt-2 text-[11.5px] tabular-nums text-[var(--text-muted)]">
          {hoveredMember ? (
            <>
              <span className="font-semibold text-[var(--text)]">{hoveredMember.name}</span>
              <span className="text-[var(--text)]">
                {hoveredMember.sharePct.toFixed(1)}% · {formatEffort(hoveredMember.effort)}
              </span>
            </>
          ) : myMember ? (
            <>
              <span className="font-semibold text-[var(--text)]">Your share</span>
              <span className="text-[var(--text)]">
                {myMember.sharePct.toFixed(1)}% · {formatEffort(myMember.effort)}
              </span>
            </>
          ) : null}
        </div>
      )}
    </div>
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
  onSelectActivity,
}: SeasonViewProps) {
  const year = season.year;
  const hasTeams = isTeamSeason(season);
  const teamAId = season.teams[0]?.id ?? "";
  const teamBId = season.teams[1]?.id ?? "";
  const teamALabel = teamAId ? getTeamLabel(teamAId, season) : "Team A";
  const teamBLabel = teamBId ? getTeamLabel(teamBId, season) : "Team B";

  const replayIndex = useMemo(
    () => computeDailyReplayIndex(yearActivities, season),
    [yearActivities, season],
  );
  const lastDayIdx = Math.max(0, replayIndex.dates.length - 1);

  const [leadMode, setLeadMode] = useState<"margin" | "totals">("margin");
  const [ladderMetric, setLadderMetric] = useState<LadderMetric>("effort");
  const [ladderScope, setLadderScope] = useState<LadderScope>("year");

  const teamAColor = teamAId ? getTeamColor(teamAId, isDark, season) : "#F97316";
  const teamBColor = teamBId ? getTeamColor(teamBId, isDark, season) : "#3B82F6";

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
  }, [ladderScope, ladderMetric, frame, yearActivities, replayIndex.roster, season.end]);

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
    return (
      <div className="p-4 sm:p-6">
        <EmptyState message={`No activities logged yet for ${year}.`} />
      </div>
    );
  }

  const teamAPts = frame?.teamEffort[teamAId] ?? 0;
  const teamBPts = frame?.teamEffort[teamBId] ?? 0;
  const leadTeamId = teamAPts >= teamBPts ? teamAId : teamBId;
  const leadTeamColor = leadTeamId ? getTeamColor(leadTeamId, isDark, season) : teamAColor;
  const leadTeamShort = leadTeamId ? getTeamShortLabel(leadTeamId, season) : "";
  const leadDiff = Math.abs(teamAPts - teamBPts);
  const activeMonth = frame?.monthNum ?? 12;
  const monthsElapsed = frame ? frame.monthNum : 12;
  const totalGroupEffort = frame
    ? frame.athletes.reduce((sum, a) => sum + a.effort, 0)
    : yearActivities.reduce((sum, a) => sum + a.effort, 0);
  const leaderAthlete = frame?.athletes[0] ?? null;

  const formatMetricVal = (row: DailyReplayAthlete): string => {
    switch (ladderMetric) {
      case "distanceKm":
        return `${Math.round(row.distanceKm).toLocaleString("en-US")} km`;
      case "elevationM":
        return `+${Math.round(row.elevationM).toLocaleString("en-US")} m`;
      case "sessions":
        return `${row.sessions}`;
      default:
        return formatEffort(row.effort);
    }
  };

  const formatGap = (row: DailyReplayAthlete): string => {
    const gap = Math.max(0, ladderMap.maxVal - row[ladderMetric]);
    if (gap === 0) return "—";
    if (ladderMetric === "distanceKm") return `-${Math.round(gap)}`;
    if (ladderMetric === "elevationM") return `-${Math.round(gap)}`;
    if (ladderMetric === "sessions") return `-${gap}`;
    return `-${formatEffort(gap)}`;
  };

  const scrollToRace = () => {
    document.getElementById("effort-race")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="border-b border-[var(--border)] bg-[var(--surface)] lg:border-x">
      {/* 1. PUNCHY HERO SCOREBOARD */}
      <section className="border-b border-[var(--border)]">
        <div className="px-4 py-5 sm:px-6 sm:py-6">
          {hasTeams ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span
                    className="h-11 w-[3px] shrink-0"
                    style={{ backgroundColor: teamAColor }}
                  />
                  <div>
                    <div className="text-xs font-medium text-[var(--text-muted)]">{teamALabel}</div>
                    <div className="font-display text-[40px] font-extrabold leading-[0.95] tracking-tight tabular-nums sm:text-[56px]">
                      {formatEffort(teamAPts)}
                    </div>
                    <div className="mt-1 text-[11px] tabular-nums text-[var(--text-subtle)]">
                      {frame?.monthWinsByTeam[teamAId] ?? 0}/{monthsElapsed} mo led
                    </div>
                  </div>
                </div>

                {/* Interactive team-colored lead callout -> scrolls to Effort Race */}
                <div className="order-3 w-full text-center sm:order-2 sm:w-auto">
                  <button
                    type="button"
                    onClick={scrollToRace}
                    className="inline-flex items-center gap-2 rounded-[3px] border px-3 py-1.5 text-xs font-bold tabular-nums transition-opacity hover:opacity-85"
                    style={{
                      borderColor: `${leadTeamColor}66`,
                      backgroundColor: `${leadTeamColor}16`,
                      color: isDark ? "#fafafa" : "#09090b",
                    }}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: leadTeamColor }}
                    />
                    {leadTeamShort} +{formatEffort(leadDiff)}
                  </button>
                  <div className="mt-1.5 text-[11px] text-[var(--text-subtle)]">
                    Through {frame ? formatDateDisplay(frame.dateStr) : String(year)}
                  </div>
                </div>

                <div className="order-2 flex items-center gap-3 text-right sm:order-3">
                  <div>
                    <div className="text-xs font-medium text-[var(--text-muted)]">{teamBLabel}</div>
                    <div className="font-display text-[40px] font-extrabold leading-[0.95] tracking-tight tabular-nums sm:text-[56px]">
                      {formatEffort(teamBPts)}
                    </div>
                    <div className="mt-1 text-[11px] tabular-nums text-[var(--text-subtle)]">
                      {frame?.monthWinsByTeam[teamBId] ?? 0}/{monthsElapsed} mo led
                    </div>
                  </div>
                  <span
                    className="h-11 w-[3px] shrink-0"
                    style={{ backgroundColor: teamBColor }}
                  />
                </div>
              </div>

              <div className="mt-5">
                <HeroLeadSparkline replayIndex={replayIndex} season={season} isDark={isDark} />
              </div>
            </>
          ) : (
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="h-11 w-[3px]" style={{ backgroundColor: teamAColor }} />
                <div>
                  <div className="text-xs font-medium text-[var(--text-muted)]">
                    {year} combined effort
                  </div>
                  <div className="font-display text-[44px] font-extrabold leading-none tabular-nums sm:text-[60px]">
                    {formatEffort(totalGroupEffort)}
                  </div>
                </div>
              </div>
              {leaderAthlete && (
                <button
                  type="button"
                  onClick={() => onOpenAthlete(leaderAthlete.name)}
                  className="inline-flex items-center gap-2 rounded-[3px] border border-[var(--border-strong)] bg-[var(--bg)] px-3 py-1.5 text-xs font-semibold"
                >
                  <AthleteAvatar name={leaderAthlete.name} color={teamAColor} size="sm" />
                  <span>
                    #1 {leaderAthlete.name} · {formatEffort(leaderAthlete.effort)}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Centered 4-stat hairline row — zero filler subtext */}
        <div className="grid grid-cols-2 divide-y divide-[var(--border)] border-t border-[var(--border)] bg-[var(--bg)]/55 text-center sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="px-3 py-3.5">
            <div className="text-[11px] text-[var(--text-subtle)]">Distance</div>
            <div className="mt-0.5 text-lg font-bold tabular-nums">
              {Math.round(goalStats.totalDist).toLocaleString("en-US")} km
            </div>
            <div className="text-[10.5px] tabular-nums text-[var(--text-muted)]">
              {goalStats.pct.toFixed(1)}% of {(season.groupDistanceGoal / 1000).toFixed(0)}k goal
            </div>
          </div>
          <div className="px-3 py-3.5">
            <div className="text-[11px] text-[var(--text-subtle)]">Moving time</div>
            <div className="mt-0.5 text-lg font-bold tabular-nums">
              {formatDuration(frame?.timeMin ?? 0)}
            </div>
          </div>
          <div className="px-3 py-3.5">
            <div className="text-[11px] text-[var(--text-subtle)]">Elevation</div>
            <div className="mt-0.5 text-lg font-bold tabular-nums">
              +{Math.round(frame?.elevationM ?? 0).toLocaleString("en-US")} m
            </div>
          </div>
          <div className="px-3 py-3.5">
            <div className="text-[11px] text-[var(--text-subtle)]">Sessions</div>
            <div className="mt-0.5 text-lg font-bold tabular-nums">
              {(frame?.sessions ?? 0).toLocaleString("en-US")}
            </div>
          </div>
        </div>
      </section>

      {/* 2. FLIP STANDINGS + BALANCED RIGHT RAIL (7/5 flush split) */}
      <section className="grid grid-cols-1 border-b border-[var(--border)] lg:grid-cols-12 lg:divide-x lg:divide-[var(--border)]">
        {/* Standings */}
        <div className="min-w-0 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border)] px-4 py-3.5 sm:px-6">
            <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">Standings</h2>
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl
                value={ladderScope}
                onChange={setLadderScope}
                options={[
                  { value: "year", label: "Year" },
                  {
                    value: "month",
                    label: frame
                      ? (replayIndex.monthStartIndices.find((m) => m.monthNum === frame.monthNum)
                          ?.label ?? "Mo")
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

          <div className="grid grid-cols-[44px_minmax(0,1fr)_56px_74px] items-center border-b border-[var(--border)] bg-[var(--bg)]/55 px-4 py-2 text-[11px] font-medium text-[var(--text-subtle)] sm:grid-cols-[46px_164px_minmax(0,1fr)_60px_82px] sm:px-6 xl:grid-cols-[46px_164px_minmax(0,1fr)_68px_60px_82px]">
            <span>#</span>
            <span>Athlete</span>
            <span className="hidden sm:block">Progress</span>
            <span className="hidden text-center xl:block">Trend</span>
            <span className="text-right">Gap</span>
            <span className="text-right">
              {ladderMetric === "effort"
                ? "Effort"
                : ladderMetric === "distanceKm"
                  ? "Dist"
                  : ladderMetric === "elevationM"
                    ? "Elev"
                    : "Sess"}
            </span>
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
              const pct =
                row[ladderMetric] > 0
                  ? Math.max(2, (row[ladderMetric] / ladderMap.maxVal) * 100)
                  : 0;

              const showDelta =
                ladderScope === "year" && ladderMetric === "effort" && safeDayIdx >= 30;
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
                  className={`group absolute inset-x-0 top-0 grid w-full grid-cols-[44px_minmax(0,1fr)_56px_74px] items-center border-b border-[var(--border)] px-4 text-left transition-transform duration-300 ease-out hover:bg-[var(--surface-hover)] sm:grid-cols-[46px_164px_minmax(0,1fr)_60px_82px] sm:px-6 xl:grid-cols-[46px_164px_minmax(0,1fr)_68px_60px_82px] ${
                    isMe ? "bg-[var(--surface-subtle)]/80" : ""
                  }`}
                >
                  <span
                    className="absolute inset-y-0 left-0 w-[3px]"
                    style={{ backgroundColor: color }}
                  />
                  <div className="flex items-center gap-1 pl-1 text-xs tabular-nums">
                    <span className="font-semibold text-[var(--text-subtle)]">
                      {String(row.rank).padStart(2, "0")}
                    </span>
                    {rankDelta > 0 && (
                      <span className="text-[9.5px] font-bold text-emerald-500">+{rankDelta}</span>
                    )}
                    {rankDelta < 0 && (
                      <span className="text-[9.5px] font-bold text-rose-500">{rankDelta}</span>
                    )}
                  </div>

                  <div className="flex min-w-0 items-center gap-2 pr-2">
                    <AthleteAvatar name={row.name} color={color} size="sm" />
                    <span className="truncate text-[13px] font-semibold text-[var(--text)] group-hover:underline">
                      {row.name}
                    </span>
                    {isMe && (
                      <span className="shrink-0 rounded-[2px] bg-[var(--text)] px-1 py-0.5 text-[8.5px] font-bold uppercase leading-none text-[var(--bg)]">
                        You
                      </span>
                    )}
                  </div>

                  <div className="hidden pr-4 sm:block">
                    <div className="h-[2.5px] w-full bg-[var(--border)]">
                      <div
                        className="h-full transition-[width] duration-300"
                        style={{ width: `${pct}%`, backgroundColor: color }}
                      />
                    </div>
                  </div>

                  <div className="hidden justify-center xl:flex">
                    <MiniSparkline
                      values={sparkMap.get(row.name) ?? []}
                      color={color}
                      activeMonth={activeMonth}
                    />
                  </div>

                  <div className="text-right text-[11.5px] tabular-nums text-[var(--text-subtle)]">
                    {formatGap(row)}
                  </div>

                  <div className="text-right text-[13px] font-bold tabular-nums text-[var(--text)]">
                    {formatMetricVal(row)}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right rail — flush internal hairline panels */}
        <div className="flex min-w-0 flex-col divide-y divide-[var(--border)] border-t border-[var(--border)] lg:col-span-5 lg:border-t-0">
          {/* Distance Goal */}
          <div className="space-y-2.5 px-4 py-4 sm:px-5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-bold tracking-tight text-[var(--text)]">
                Group Distance Goal
              </h3>
              <span className="text-xs font-bold tabular-nums text-[var(--text)]">
                {goalStats.pct.toFixed(1)}%
              </span>
            </div>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-display text-3xl font-extrabold leading-none tabular-nums">
                {Math.round(goalStats.totalDist).toLocaleString("en-US")} km
              </span>
              <span className="text-xs tabular-nums text-[var(--text-muted)]">
                / {season.groupDistanceGoal.toLocaleString("en-US")} km
              </span>
            </div>
            <div className="h-2 w-full bg-[var(--surface-subtle)]">
              <div
                className="h-full"
                style={{
                  width: `${Math.min(100, goalStats.pct)}%`,
                  backgroundColor: isDark ? "#fafafa" : "#09090b",
                }}
              />
            </div>
            <div className="grid grid-cols-3 gap-2 pt-1 text-center text-xs tabular-nums">
              <div>
                <div className="text-[11px] text-[var(--text-subtle)]">Daily avg</div>
                <div className="font-bold text-[var(--text)]">{goalStats.dailyRate.toFixed(1)} km</div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--text-subtle)]">Projected</div>
                <div className="font-bold text-[var(--text)]">
                  {Math.round(goalStats.projected).toLocaleString("en-US")} km
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--text-subtle)]">Remaining</div>
                <div className="font-bold text-[var(--text)]">
                  {Math.round(goalStats.remaining).toLocaleString("en-US")} km
                </div>
              </div>
            </div>
          </div>

          {/* Team Breakdown */}
          {hasTeams && (
            <TeamRosterSharePanel
              yearActivities={yearActivities}
              season={season}
              winProb={winProb}
              me={me}
              isDark={isDark}
              onOpenAthlete={onOpenAthlete}
            />
          )}

          {/* Season Records — crisp hairline rows (no nested cards) */}
          <div className="px-4 py-4 sm:px-5">
            <h3 className="mb-2 text-sm font-bold tracking-tight text-[var(--text)]">
              Season Records
            </h3>
            <div className="divide-y divide-[var(--border)] text-[12.5px]">
              {[
                records.biggestSession && {
                  label: "Highest effort",
                  sub: `${records.biggestSession.name} · ${records.biggestSession.distanceKm.toFixed(1)} km ${records.biggestSession.type}`,
                  val: formatEffort(records.biggestSession.effort),
                  onClick: () =>
                    onSelectActivity
                      ? onSelectActivity(records.biggestSession!)
                      : onOpenAthlete(records.biggestSession!.name),
                },
                records.longestNonRun && {
                  label: `Longest ${records.longestNonRun.type.toLowerCase()}`,
                  sub: `${records.longestNonRun.name} · ${formatDateDisplay(records.longestNonRun.dateStr)}`,
                  val: `${Math.round(records.longestNonRun.distanceKm)} km`,
                  onClick: () =>
                    onSelectActivity
                      ? onSelectActivity(records.longestNonRun!)
                      : onOpenAthlete(records.longestNonRun!.name),
                },
                records.biggestClimb && {
                  label: "Most elevation",
                  sub: `${records.biggestClimb.name} · ${records.biggestClimb.type}`,
                  val: `+${Math.round(records.biggestClimb.elevationM).toLocaleString("en-US")} m`,
                  onClick: () =>
                    onSelectActivity
                      ? onSelectActivity(records.biggestClimb!)
                      : onOpenAthlete(records.biggestClimb!.name),
                },
                records.mostSessions && {
                  label: "Most sessions",
                  sub: records.mostSessions.name,
                  val: `${records.mostSessions.sessions}`,
                  onClick: () => onOpenAthlete(records.mostSessions!.name),
                },
                records.longestDayStreak && {
                  label: "Longest streak",
                  sub: records.longestDayStreak.name,
                  val: `${records.longestDayStreak.days}d`,
                  onClick: () => onOpenAthlete(records.longestDayStreak!.name),
                },
                records.closestRivalry && {
                  label: "Closest finish",
                  sub: `${records.closestRivalry.a1.name} vs ${records.closestRivalry.a2.name}`,
                  val: formatEffort(records.closestRivalry.gap),
                  onClick: () =>
                    onOpenMatchup(
                      records.closestRivalry!.a1.name,
                      records.closestRivalry!.a2.name,
                    ),
                },
              ]
                .filter(Boolean)
                .map((item) => {
                  const r = item!;
                  return (
                    <button
                      key={r.label}
                      type="button"
                      onClick={r.onClick}
                      className="flex w-full items-center justify-between gap-2 py-2.5 text-left transition-colors hover:bg-[var(--surface-hover)]"
                    >
                      <div className="min-w-0">
                        <div className="text-[var(--text-muted)]">{r.label}</div>
                        <div className="truncate text-[11px] text-[var(--text-subtle)]">{r.sub}</div>
                      </div>
                      <span className="flex shrink-0 items-center gap-1 font-bold tabular-nums text-[var(--text)]">
                        {r.val}
                        <ArrowUpRight className="h-3 w-3 text-[var(--text-subtle)]" />
                      </span>
                    </button>
                  );
                })}
            </div>
          </div>
        </div>
      </section>

      {/* 3. Full-Width Effort Race */}
      {hasTeams && (
        <section id="effort-race" className="scroll-mt-14 border-b border-[var(--border)] px-4 py-4 sm:px-6 sm:py-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
            <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">Effort Race</h2>
            <SegmentedControl
              value={leadMode}
              onChange={setLeadMode}
              options={[
                { value: "margin", label: "Lead Margin" },
                { value: "totals", label: "Cumulative" },
              ]}
            />
          </div>
          <SeasonSwingChart
            replayIndex={replayIndex}
            season={season}
            playDayIdx={safeDayIdx}
            mode={leadMode}
            isDark={isDark}
          />
        </section>
      )}

      {/* 4. Full-Width Activity Matrix */}
      <section className="border-b border-[var(--border)] px-4 py-4 sm:px-6 sm:py-5">
        <ActivityMatrix
          yearActivities={yearActivities}
          season={season}
          todayStr={todayStr}
          isDark={isDark}
          me={me}
          onOpenAthlete={onOpenAthlete}
          onSelectActivity={onSelectActivity}
        />
      </section>

      {/* 5. Flush 6/6 Split: Session Landscape + By Day of Week */}
      <section className="grid grid-cols-1 divide-y divide-[var(--border)] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
        <div className="min-w-0 px-4 py-4 sm:px-6 sm:py-5 lg:col-span-6">
          <SessionLandscape
            yearActivities={yearActivities}
            season={season}
            isDark={isDark}
            me={me}
            onOpenAthlete={onOpenAthlete}
            onSelectActivity={onSelectActivity}
          />
        </div>
        <div className="min-w-0 lg:col-span-6">
          <WeeklyRhythmPanel yearActivities={yearActivities} season={season} isDark={isDark} />
        </div>
      </section>
    </div>
  );
}
