import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Check, ChevronDown, ChevronUp, Copy, Link2, Trophy } from "lucide-react";
import type * as echarts from "echarts";
import { AthleteAvatar } from "../components/AthleteAvatar";
import { EChart, chartThemeColors } from "../components/EChart";
import { HeroLeadSparkline } from "../components/HeroLeadSparkline";
import { JourneyMap } from "../components/JourneyMap";
import { ScaleVisuals } from "../components/ScaleVisuals";
import { SeasonSwingChart } from "../components/SeasonSwingChart";
import { EmptyState, SegmentedControl, Select } from "../components/ui";
import { ATHLETE_PALETTE, AUCKLAND_COORDS, DISTANCE_LANDMARKS } from "../lib/constants";
import type { Activity } from "../lib/data";
import {
  computeDailyReplayIndex,
  computeMilestoneCrossingDates,
  computeMonthDetail,
  computeMonthlyRankHistory,
  computeMonthlyTeamResults,
  computePersonalWrapped,
  computeSeasonRecords,
  computeStandings,
  computeTeamSportBreakdown,
  formatDateDisplay,
  formatDuration,
  formatEffort,
  formatPersonalShareSummary,
  getDistanceJourneyMilestones,
} from "../lib/metrics";
import {
  type SeasonConfig,
  getTeamColor,
  getTeamLabel,
  getTeamShortLabel,
  isTeamSeason,
} from "../lib/seasons";

interface ReplayViewProps {
  yearActivities: Activity[];
  season: SeasonConfig;
  isDark: boolean;
  me?: string | null;
  subview: "group" | "personal";
  selectedAthlete: string;
  onSubviewChange: (sub: "group" | "personal") => void;
  onSelectAthlete: (athlete: string) => void;
  onOpenAthlete: (athlete: string) => void;
  onSelectActivity?: (activity: Activity) => void;
}

export function ReplayView({
  yearActivities,
  season,
  isDark,
  me = null,
  subview,
  selectedAthlete,
  onSubviewChange,
  onSelectAthlete,
  onOpenAthlete,
  onSelectActivity,
}: ReplayViewProps) {
  const year = season.year;
  const [showFullStandings, setShowFullStandings] = useState(true);
  const [selectedMonthNum, setSelectedMonthNum] = useState<number | null>(null);
  const [focusedStop, setFocusedStop] = useState<{ name: string; lon: number; lat: number } | null>(null);
  const [bumpFilter, setBumpFilter] = useState<string>("All");
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [leadMode, setLeadMode] = useState<"margin" | "totals">("margin");

  useEffect(() => {
    setBumpFilter("All");
    setSelectedMonthNum(null);
  }, [season.year]);

  const tc = chartThemeColors(isDark);
  const hasTeams = isTeamSeason(season);
  const standings = useMemo(() => computeStandings(yearActivities), [yearActivities]);
  const replayIndex = useMemo(
    () => computeDailyReplayIndex(yearActivities, season),
    [yearActivities, season],
  );
  const records = useMemo(() => computeSeasonRecords(yearActivities), [yearActivities]);
  const monthlyResults = useMemo(
    () => computeMonthlyTeamResults(yearActivities, year),
    [yearActivities, year],
  );
  const sportBreakdown = useMemo(() => computeTeamSportBreakdown(yearActivities), [yearActivities]);
  const rankHistory = useMemo(() => computeMonthlyRankHistory(yearActivities), [yearActivities]);

  const totalKm = useMemo(
    () => yearActivities.reduce((s, a) => s + a.distanceKm, 0),
    [yearActivities],
  );
  const totalElevationM = useMemo(
    () => yearActivities.reduce((s, a) => s + a.elevationM, 0),
    [yearActivities],
  );
  const totalTimeMin = useMemo(
    () => yearActivities.reduce((s, a) => s + a.timeMin, 0),
    [yearActivities],
  );
  const journey = useMemo(() => getDistanceJourneyMilestones(totalKm), [totalKm]);

  const activeMonthDetail = useMemo(
    () => (selectedMonthNum ? computeMonthDetail(yearActivities, selectedMonthNum) : null),
    [yearActivities, selectedMonthNum],
  );

  const routeStops = useMemo(() => {
    const names = ["Sydney", "Perth", "Bali", "Jakarta"];
    const found = names
      .map((n) => DISTANCE_LANDMARKS.find((l) => l.name === n))
      .filter((l): l is NonNullable<typeof l> => Boolean(l));
    return [
      { name: "Auckland", km: 0, lon: AUCKLAND_COORDS.lon, lat: AUCKLAND_COORDS.lat },
      ...found.map((l) => ({ name: l.name, km: l.km, lon: l.lon, lat: l.lat })),
    ];
  }, []);

  const crossingDates = useMemo(
    () => computeMilestoneCrossingDates(yearActivities, DISTANCE_LANDMARKS),
    [yearActivities],
  );

  const maxRouteKm = routeStops[routeStops.length - 1]?.km ?? 7635;
  const pinPct = Math.min(100, Math.max(0, (totalKm / maxRouteKm) * 100));

  const activeAthlete = useMemo(() => {
    if (selectedAthlete && standings.some((s) => s.name === selectedAthlete)) {
      return selectedAthlete;
    }
    if (me && standings.some((s) => s.name === me)) {
      return me;
    }
    return standings[0]?.name ?? "";
  }, [selectedAthlete, me, standings]);

  const wrapped = useMemo(
    () => (activeAthlete ? computePersonalWrapped(yearActivities, activeAthlete, season) : null),
    [yearActivities, activeAthlete, season],
  );

  const teamMonthWins = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const r of monthlyResults) {
      if (r.winner) counts[r.winner] = (counts[r.winner] ?? 0) + 1;
    }
    return counts;
  }, [monthlyResults]);

  const top3 = standings.slice(0, 3);
  const rest = standings.slice(3);
  const maxRestEffort = Math.max(...rest.map((r) => r.effort), 1);

  const monthlyVolOption = useMemo<echarts.EChartsOption>(() => {
    const teamNames = Array.from(new Set(yearActivities.map((a) => a.team))).sort();
    const totals = monthlyResults.map((r) =>
      teamNames.reduce((sum, t) => sum + (r.totals[t] ?? 0), 0),
    );
    return {
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.tooltipText, fontSize: 12 },
      },
      legend: {
        top: 0,
        left: 0,
        icon: "roundRect",
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { color: tc.muted, fontSize: 11 },
      },
      grid: { left: 6, right: 6, top: 34, bottom: 24, containLabel: true },
      xAxis: {
        type: "category",
        data: monthlyResults.map((r) => r.monthLabel),
        axisLine: { lineStyle: { color: tc.axisLine } },
        axisTick: { show: false },
        axisLabel: { color: tc.muted, fontSize: 11 },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { color: tc.grid } },
        axisLabel: { color: tc.muted, fontSize: 11 },
      },
      series: teamNames.map((team, idx) => ({
        name: team,
        type: "bar",
        stack: "total",
        barMaxWidth: 30,
        itemStyle: {
          color: getTeamColor(team, isDark, season),
          borderRadius: idx === teamNames.length - 1 ? [3, 3, 0, 0] : [0, 0, 0, 0],
        },
        label:
          idx === teamNames.length - 1
            ? {
                show: true,
                position: "top",
                color: tc.muted,
                fontSize: 10,
                fontWeight: 600,
                formatter: (p: unknown) => {
                  const tot = totals[(p as { dataIndex: number }).dataIndex] ?? 0;
                  return tot > 0 ? String(Math.round(tot)) : "";
                },
              }
            : { show: false },
        data: monthlyResults.map((r) => Number((r.totals[team] ?? 0).toFixed(1))),
      })),
    };
  }, [yearActivities, monthlyResults, tc, isDark, season]);

  const sportOption = useMemo<echarts.EChartsOption>(() => {
    const teamNames = Array.from(new Set(yearActivities.map((a) => a.team))).sort();
    const reversed = [...sportBreakdown].reverse();
    return {
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.tooltipText, fontSize: 12 },
        valueFormatter: (val) => {
          const n = Number(val);
          return n > 0 && n < 0.5 ? "<1%" : `${n.toFixed(1)}%`;
        },
      },
      legend: {
        top: 0,
        left: 0,
        icon: "roundRect",
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { color: tc.muted, fontSize: 11 },
      },
      grid: { left: 6, right: 34, top: 34, bottom: 8, containLabel: true },
      xAxis: {
        type: "value",
        min: 0,
        max: (v) => Math.min(100, Math.max(20, Math.ceil((v.max + 10) / 20) * 20)),
        interval: 20,
        splitLine: { lineStyle: { color: tc.grid } },
        axisLabel: { color: tc.muted, fontSize: 10, formatter: "{value}%" },
      },
      yAxis: {
        type: "category",
        data: reversed.map((s) => s.sport),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: tc.text, fontSize: 11 },
      },
      series: teamNames.map((team) => ({
        name: team,
        type: "bar",
        barMaxWidth: 11,
        itemStyle: {
          color: getTeamColor(team, isDark, season),
          borderRadius: [0, 3, 3, 0],
        },
        label: {
          show: true,
          position: "right",
          color: tc.muted,
          fontSize: 10,
          formatter: (p: unknown) => {
            const v = Number((p as { value: number }).value);
            if (v <= 0) return "";
            return v < 0.5 ? "<1%" : `${Math.round(v)}%`;
          },
        },
        data: reversed.map((s) => Number((s.totalsByTeam[team]?.pct ?? 0).toFixed(1))),
      })),
    };
  }, [yearActivities, sportBreakdown, tc, isDark, season]);

  const rankBumpOption = useMemo<echarts.EChartsOption>(() => {
    const n = rankHistory.athletes.length;
    if (n === 0) return {};
    return {
      tooltip: {
        trigger: "item",
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const p = params as { seriesName: string; dataIndex: number };
          const athlete = rankHistory.athletes.find((a) => a.name === p.seriesName);
          if (!athlete) return "";
          const rank = athlete.ranks[p.dataIndex];
          const eff = athlete.cumEfforts[p.dataIndex];
          const prev = p.dataIndex > 0 ? athlete.ranks[p.dataIndex - 1] : rank;
          const delta = prev - rank;
          const deltaStr = p.dataIndex === 0 ? "" : delta > 0 ? ` (+${delta})` : delta < 0 ? ` (${delta})` : " (0)";
          return `<strong>${athlete.name}</strong><br/>${rankHistory.months[p.dataIndex]}: #${rank}${deltaStr}<br/>Cumulative Effort: ${formatEffort(eff)}`;
        },
      },
      grid: { left: 32, right: 68, top: 14, bottom: 28 },
      xAxis: {
        type: "category",
        data: rankHistory.months,
        boundaryGap: false,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: tc.muted, fontSize: 11, hideOverlap: true },
      },
      yAxis: {
        type: "value",
        inverse: true,
        min: 0.6,
        max: n + 0.4,
        interval: 1,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { lineStyle: { color: tc.grid } },
        axisLabel: {
          color: tc.muted,
          fontSize: 11,
          formatter: (val: number) => (Number.isInteger(val) && val >= 1 && val <= n ? `#${val}` : ""),
        },
      },
      series: rankHistory.athletes.map((a, idx) => {
        const color = ATHLETE_PALETTE[idx % ATHLETE_PALETTE.length];
        const isHighlighted =
          bumpFilter === "All" ||
          (season.teams.some((t) => t.id === bumpFilter) && a.team === bumpFilter) ||
          bumpFilter === a.name;
        const lineOpacity = bumpFilter === "All" ? 0.78 : isHighlighted ? 0.96 : 0.14;
        const itemOpacity = bumpFilter === "All" ? 0.88 : isHighlighted ? 1 : 0.14;
        const lineWidth = bumpFilter !== "All" && isHighlighted ? 3 : 2;
        return {
          name: a.name,
          type: "line",
          smooth: 0.35,
          symbol: "circle",
          symbolSize: bumpFilter !== "All" && isHighlighted ? 6.5 : 5,
          showSymbol: true,
          z: isHighlighted ? 3 : 1,
          lineStyle: { width: lineWidth, opacity: lineOpacity, color },
          itemStyle: { color, opacity: itemOpacity },
          emphasis: {
            focus: "series",
            lineStyle: { width: 3.5, opacity: 1 },
            itemStyle: { opacity: 1 },
          },
          blur: {
            lineStyle: { opacity: 0.14 },
            itemStyle: { opacity: 0.14 },
          },
          endLabel: {
            show: true,
            distance: 8,
            color,
            opacity: bumpFilter === "All" ? 0.95 : isHighlighted ? 1 : 0.25,
            fontSize: 11,
            fontWeight: isHighlighted ? 600 : 400,
            formatter: "{a}",
          },
          data: a.ranks,
        };
      }),
    };
  }, [rankHistory, tc, bumpFilter, season.teams]);

  const personalMonthlyOption = useMemo<echarts.EChartsOption>(() => {
    if (!wrapped) return {};
    const teamColor = getTeamColor(wrapped.team, isDark, season);
    const maxEff = Math.max(...wrapped.monthlyEffort.map((m) => m.effort), 1);
    return {
      animation: false,
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.tooltipText, fontSize: 12 },
        valueFormatter: (v) => `${formatEffort(Number(v))} effort`,
      },
      grid: { left: 4, right: 4, top: 24, bottom: 22 },
      xAxis: {
        type: "category",
        data: wrapped.monthlyEffort.map((m) => m.monthLabel),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: tc.muted, fontSize: 10, interval: 0 },
      },
      yAxis: { type: "value", show: false, max: maxEff * 1.25 },
      series: [
        {
          type: "bar",
          barMaxWidth: 28,
          data: wrapped.monthlyEffort.map((m) => {
            const isPeak = wrapped.peakMonth?.monthLabel === m.monthLabel;
            return {
              value: Number(m.effort.toFixed(1)),
              itemStyle: {
                color: teamColor,
                opacity: isPeak ? 1 : isDark ? 0.42 : 0.36,
                borderRadius: [3, 3, 0, 0],
              },
            };
          }),
          label: {
            show: true,
            position: "top",
            color: tc.muted,
            fontSize: 10,
            formatter: (p: unknown) => {
              const v = Number((p as { value: number }).value);
              return v > 0 ? String(Math.round(v)) : "";
            },
          },
        },
      ],
    };
  }, [wrapped, tc, isDark, season]);

  if (yearActivities.length === 0) {
    return <EmptyState message={`No activities logged for ${year}.`} />;
  }

  const handleCopySummary = async () => {
    if (!wrapped) return;
    const text = formatPersonalShareSummary(wrapped);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopiedSummary(true);
    window.setTimeout(() => setCopiedSummary(false), 2000);
  };

  const handleCopyLink = async () => {
    if (!wrapped) return;
    const url = `${window.location.origin}${window.location.pathname}#replay/${encodeURIComponent(wrapped.name)}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // ignore
    }
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 2000);
  };

  const podiumOrder = [1, 0, 2].filter((idx) => top3[idx]);
  const podiumHeights: Record<number, string> = {
    1: "md:min-h-[196px]",
    2: "md:min-h-[156px]",
    3: "md:min-h-[132px]",
  };

  const lastDayIdx = Math.max(0, replayIndex.dates.length - 1);
  const frame = replayIndex.frames[lastDayIdx];
  const teamAId = season.teams[0]?.id ?? "";
  const teamBId = season.teams[1]?.id ?? "";
  const teamALabel = teamAId ? getTeamLabel(teamAId, season) : "Team A";
  const teamBLabel = teamBId ? getTeamLabel(teamBId, season) : "Team B";
  const teamAShort = teamAId ? getTeamShortLabel(teamAId, season) : "Team A";
  const teamBShort = teamBId ? getTeamShortLabel(teamBId, season) : "Team B";
  const teamAColor = teamAId ? getTeamColor(teamAId, isDark, season) : isDark ? "#F97316" : "#EA580C";
  const teamBColor = teamBId ? getTeamColor(teamBId, isDark, season) : isDark ? "#3B82F6" : "#2563EB";
  const teamAPts = frame?.teamEffort[teamAId] ?? 0;
  const teamBPts = frame?.teamEffort[teamBId] ?? 0;
  const isTie = Math.abs(teamAPts - teamBPts) < 0.001;
  const aWon = !isTie && teamAPts > teamBPts;
  const bWon = !isTie && teamBPts > teamAPts;
  const leadTeamId = isTie ? null : aWon ? teamAId : teamBId;
  const leadTeamColor = leadTeamId ? getTeamColor(leadTeamId, isDark, season) : teamAColor;
  const leadTeamLabel = aWon ? teamAShort : teamBShort;
  const leadDiff = Math.abs(teamAPts - teamBPts);
  const monthsElapsed = frame ? frame.monthNum : 12;
  const peakALead = teamAId ? replayIndex.peakLeadByTeam[teamAId] ?? null : null;
  const peakBLead = teamBId ? replayIndex.peakLeadByTeam[teamBId] ?? null : null;

  const scrollToReviewRace = () => {
    document.getElementById("review-race")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="border-b border-[var(--border)] bg-[var(--surface)] lg:border-x">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-4 sm:px-6">
        <h1 className="text-xl font-bold tracking-tight text-[var(--text)] sm:text-2xl">
          {year} in Review
        </h1>

        <div className="flex flex-wrap items-center gap-2.5">
          <SegmentedControl
            value={subview}
            onChange={onSubviewChange}
            options={[
              { value: "group", label: "Group Recap" },
              { value: "personal", label: "My Year" },
            ]}
          />
          {subview === "personal" && (
            <Select
              ariaLabel="Select athlete"
              value={activeAthlete}
              onChange={onSelectAthlete}
              options={standings.map((s) => ({
                value: s.name,
                label: `#${s.rank} ${s.name}`,
              }))}
            />
          )}
        </div>
      </div>

      {subview === "group" ? (
        <>
          {/* 1. Final Team Scoreboard */}
          {hasTeams && (
            <section
              className="relative border-b border-[var(--border)]"
              style={
                !isTie
                  ? {
                      borderTop: `2px solid ${leadTeamColor}`,
                      background: `linear-gradient(180deg, ${leadTeamColor}14 0%, transparent 62%)`,
                    }
                  : undefined
              }
            >
              <div className="px-4 py-5 sm:px-6 sm:py-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className={`flex items-center gap-3 ${bWon ? "opacity-75" : ""}`}>
                    <span
                      className={`shrink-0 ${aWon ? "h-12 w-[4px]" : "h-10 w-[3px]"}`}
                      style={{ backgroundColor: teamAColor }}
                    />
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
                        <span>{teamALabel}</span>
                        {aWon && (
                          <span
                            className="inline-flex items-center gap-1 rounded-[3px] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                            style={{
                              backgroundColor: `${teamAColor}22`,
                              color: teamAColor,
                            }}
                          >
                            <Trophy className="h-2.5 w-2.5" />
                            Winner
                          </span>
                        )}
                      </div>
                      <div className="font-display text-[40px] font-extrabold leading-[0.95] tracking-tight tabular-nums text-[var(--text)] sm:text-[56px]">
                        {formatEffort(teamAPts)}
                      </div>
                      <div className="mt-1 text-[11px] tabular-nums text-[var(--text-subtle)]">
                        {frame?.monthWinsByTeam[teamAId] ?? 0}/{monthsElapsed} mo led
                      </div>
                    </div>
                  </div>

                  <div className="order-3 w-full text-center sm:order-2 sm:w-auto">
                    <button
                      type="button"
                      onClick={scrollToReviewRace}
                      className="inline-flex items-center gap-2 rounded-[3px] border px-3 py-1.5 text-xs font-bold tabular-nums transition-opacity hover:opacity-85"
                      style={{
                        borderColor: isTie ? "var(--border-strong)" : `${leadTeamColor}80`,
                        backgroundColor: isTie ? "var(--surface-subtle)" : `${leadTeamColor}1e`,
                        color: isDark ? "#fafafa" : "#09090b",
                      }}
                    >
                      {!isTie && (
                        <Trophy className="h-3.5 w-3.5 shrink-0" style={{ color: leadTeamColor }} />
                      )}
                      {isTie
                        ? "Dead heat · Tie"
                        : `${leadTeamLabel} win · +${formatEffort(leadDiff)}`}
                    </button>
                    <div className="mt-1.5 text-[11px] text-[var(--text-subtle)]">
                      Final · {frame ? formatDateDisplay(frame.dateStr) : String(year)}
                    </div>
                  </div>

                  <div
                    className={`order-2 flex items-center gap-3 text-right sm:order-3 ${aWon ? "opacity-75" : ""}`}
                  >
                    <div>
                      <div className="flex items-center justify-end gap-1.5 text-xs font-medium text-[var(--text-muted)]">
                        {bWon && (
                          <span
                            className="inline-flex items-center gap-1 rounded-[3px] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                            style={{
                              backgroundColor: `${teamBColor}22`,
                              color: teamBColor,
                            }}
                          >
                            <Trophy className="h-2.5 w-2.5" />
                            Winner
                          </span>
                        )}
                        <span>{teamBLabel}</span>
                      </div>
                      <div className="font-display text-[40px] font-extrabold leading-[0.95] tracking-tight tabular-nums text-[var(--text)] sm:text-[56px]">
                        {formatEffort(teamBPts)}
                      </div>
                      <div className="mt-1 text-[11px] tabular-nums text-[var(--text-subtle)]">
                        {frame?.monthWinsByTeam[teamBId] ?? 0}/{monthsElapsed} mo led
                      </div>
                    </div>
                    <span
                      className={`shrink-0 ${bWon ? "h-12 w-[4px]" : "h-10 w-[3px]"}`}
                      style={{ backgroundColor: teamBColor }}
                    />
                  </div>
                </div>

                <div className="mt-5">
                  <HeroLeadSparkline replayIndex={replayIndex} season={season} isDark={isDark} />
                </div>
              </div>

              <div className="grid grid-cols-2 divide-y divide-[var(--border)] border-t border-[var(--border)] bg-[var(--bg)]/55 text-center sm:grid-cols-4 sm:divide-x sm:divide-y-0">
                <div className="px-3 py-3.5">
                  <div className="text-[11px] text-[var(--text-subtle)]">Distance</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text)]">
                    {Math.round(frame?.distanceKm ?? 0).toLocaleString("en-US")} km
                  </div>
                </div>
                <div className="px-3 py-3.5">
                  <div className="text-[11px] text-[var(--text-subtle)]">Moving time</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text)]">
                    {formatDuration(frame?.timeMin ?? 0)}
                  </div>
                </div>
                <div className="px-3 py-3.5">
                  <div className="text-[11px] text-[var(--text-subtle)]">Elevation</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text)]">
                    +{Math.round(frame?.elevationM ?? 0).toLocaleString("en-US")} m
                  </div>
                </div>
                <div className="px-3 py-3.5">
                  <div className="text-[11px] text-[var(--text-subtle)]">Sessions</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text)]">
                    {(frame?.sessions ?? 0).toLocaleString("en-US")}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* 2. Effort Race Swing Chart */}
          {hasTeams && replayIndex.dates.length > 0 && (
            <section
              id="review-race"
              className="scroll-mt-14 border-b border-[var(--border)] px-4 py-4 sm:px-6 sm:py-5"
            >
              <div className="mb-2 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">
                    Effort Race
                  </h2>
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
                playDayIdx={lastDayIdx}
                mode={leadMode}
                isDark={isDark}
              />
            </section>
          )}

          {/* 3. Architectural Podium + Full Standings */}
          <section className="space-y-4 border-b border-[var(--border)] px-4 py-5 sm:px-6">
            <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">Final Standings</h2>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3 md:items-end">
              {podiumOrder.map((idx) => {
                const row = top3[idx];
                const teamColor = getTeamColor(row.team, isDark, season);
                const mobileOrder =
                  row.rank === 1
                    ? "order-1 md:order-none"
                    : row.rank === 2
                      ? "order-2 md:order-none"
                      : "order-3 md:order-none";
                return (
                  <button
                    key={row.name}
                    type="button"
                    onClick={() => {
                      onSelectAthlete(row.name);
                      onSubviewChange("personal");
                    }}
                    className={`group flex flex-col justify-between rounded-[4px] border border-[var(--border)] bg-[var(--bg)]/50 p-4 text-left transition-colors hover:border-[var(--border-strong)] sm:p-5 ${podiumHeights[row.rank] ?? ""} ${mobileOrder}`}
                    style={{ borderTop: `3px solid ${teamColor}` }}
                  >
                    <div className="flex items-center gap-3">
                      <AthleteAvatar name={row.name} color={teamColor} size="lg" />
                      <div className="min-w-0">
                        <span className="text-[11px] font-semibold tabular-nums text-[var(--text-subtle)]">
                          #{String(row.rank).padStart(2, "0")}
                        </span>
                        <div className="truncate text-lg font-bold leading-tight tracking-tight text-[var(--text)] group-hover:underline">
                          {row.name}
                        </div>
                      </div>
                    </div>

                    <div className="mt-4">
                      <div className="font-display text-4xl font-extrabold leading-none tracking-tight tabular-nums text-[var(--text)] sm:text-5xl">
                        {formatEffort(row.effort)}
                      </div>
                      <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-[var(--text-muted)]">
                        <span>{Math.round(row.distanceKm).toLocaleString("en-US")} km</span>
                        <span>{row.sessions} sessions</span>
                        <span>{formatDuration(row.timeMin)}</span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {rest.length > 0 && (
              <div className="overflow-hidden rounded-[4px] border border-[var(--border)] bg-[var(--surface)]">
                <button
                  type="button"
                  onClick={() => setShowFullStandings((v) => !v)}
                  className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-semibold text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                >
                  <span>Full Standings (4th–{standings.length}th)</span>
                  {showFullStandings ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </button>
                {showFullStandings && (
                  <div className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
                    {rest.map((row) => {
                      const color = getTeamColor(row.team, isDark, season);
                      const pct =
                        row.effort > 0 ? Math.max(2, (row.effort / maxRestEffort) * 100) : 0;
                      return (
                        <button
                          key={row.name}
                          type="button"
                          onClick={() => onOpenAthlete(row.name)}
                          className="relative grid w-full grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-[var(--surface-hover)] sm:grid-cols-[36px_164px_minmax(0,1fr)_136px]"
                        >
                          <span
                            className="absolute inset-y-0 left-0 w-[3px]"
                            style={{ backgroundColor: color }}
                            aria-hidden="true"
                          />
                          <span className="pl-1 text-xs font-semibold tabular-nums text-[var(--text-subtle)]">
                            {String(row.rank).padStart(2, "0")}
                          </span>
                          <span className="flex min-w-0 items-center gap-2">
                            <AthleteAvatar name={row.name} color={color} size="sm" />
                            <span className="truncate text-[13px] font-semibold text-[var(--text)]">
                              {row.name}
                            </span>
                          </span>
                          <div className="hidden h-[2.5px] w-full bg-[var(--border)] sm:block">
                            <div
                              className="h-full"
                              style={{ width: `${pct}%`, backgroundColor: color }}
                            />
                          </div>
                          <div className="text-right tabular-nums">
                            <div className="text-[13px] font-bold text-[var(--text)]">
                              {formatEffort(row.effort)}
                            </div>
                            <div className="text-[10.5px] text-[var(--text-subtle)]">
                              {Math.round(row.distanceKm).toLocaleString("en-US")} km ·{" "}
                              {row.sessions} {row.sessions === 1 ? "session" : "sessions"}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 4. Season Records — sharp gap-px architectural grid */}
          <section className="border-b border-[var(--border)] px-4 py-4 sm:px-6 sm:py-5">
            <h2 className="mb-3 text-sm font-bold tracking-tight text-[var(--text)]">
              Season Records
            </h2>
            <div className="grid grid-cols-1 gap-px border border-[var(--border)] bg-[var(--border)] sm:grid-cols-2 lg:grid-cols-3">
              {records.biggestSession && (
                <button
                  type="button"
                  onClick={() =>
                    onSelectActivity
                      ? onSelectActivity(records.biggestSession!)
                      : onOpenAthlete(records.biggestSession!.name)
                  }
                  className="group bg-[var(--bg)] p-3.5 text-left transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-subtle)]">
                    <span>Highest effort</span>
                    <ArrowUpRight className="h-3 w-3 opacity-70" />
                  </div>
                  <div className="font-display mt-1 text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                    {formatEffort(records.biggestSession.effort)}
                  </div>
                  <div className="mt-1 truncate text-[11.5px] text-[var(--text-muted)]">
                    {records.biggestSession.name} · {records.biggestSession.distanceKm.toFixed(1)}{" "}
                    km {records.biggestSession.type}
                  </div>
                </button>
              )}

              {records.longestNonRun && (
                <button
                  type="button"
                  onClick={() =>
                    onSelectActivity
                      ? onSelectActivity(records.longestNonRun!)
                      : onOpenAthlete(records.longestNonRun!.name)
                  }
                  className="group bg-[var(--bg)] p-3.5 text-left transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-subtle)]">
                    <span>Longest {records.longestNonRun.type.toLowerCase()}</span>
                    <ArrowUpRight className="h-3 w-3 opacity-70" />
                  </div>
                  <div className="font-display mt-1 text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                    {Math.round(records.longestNonRun.distanceKm)} km
                  </div>
                  <div className="mt-1 truncate text-[11.5px] text-[var(--text-muted)]">
                    {records.longestNonRun.name} ·{" "}
                    {formatDateDisplay(records.longestNonRun.dateStr)}
                  </div>
                </button>
              )}

              {records.biggestClimb && (
                <button
                  type="button"
                  onClick={() =>
                    onSelectActivity
                      ? onSelectActivity(records.biggestClimb!)
                      : onOpenAthlete(records.biggestClimb!.name)
                  }
                  className="group bg-[var(--bg)] p-3.5 text-left transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-subtle)]">
                    <span>Most elevation</span>
                    <ArrowUpRight className="h-3 w-3 opacity-70" />
                  </div>
                  <div className="font-display mt-1 text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                    +{Math.round(records.biggestClimb.elevationM).toLocaleString("en-US")} m
                  </div>
                  <div className="mt-1 truncate text-[11.5px] text-[var(--text-muted)]">
                    {records.biggestClimb.name} · {records.biggestClimb.type}
                  </div>
                </button>
              )}

              {records.mostSessions && (
                <button
                  type="button"
                  onClick={() => onOpenAthlete(records.mostSessions!.name)}
                  className="group bg-[var(--bg)] p-3.5 text-left transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-subtle)]">
                    <span>Most sessions</span>
                    <ArrowUpRight className="h-3 w-3 opacity-70" />
                  </div>
                  <div className="font-display mt-1 text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                    {records.mostSessions.sessions}
                  </div>
                  <div className="mt-1 truncate text-[11.5px] text-[var(--text-muted)]">
                    {records.mostSessions.name}
                    {hasTeams ? ` · ${getTeamLabel(records.mostSessions.team, season)}` : ""}
                  </div>
                </button>
              )}

              {records.longestDayStreak && (
                <button
                  type="button"
                  onClick={() => onOpenAthlete(records.longestDayStreak!.name)}
                  className="group bg-[var(--bg)] p-3.5 text-left transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-subtle)]">
                    <span>Longest streak</span>
                    <ArrowUpRight className="h-3 w-3 opacity-70" />
                  </div>
                  <div className="font-display mt-1 text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                    {records.longestDayStreak.days}d
                  </div>
                  <div className="mt-1 truncate text-[11.5px] text-[var(--text-muted)]">
                    {records.longestDayStreak.name}
                    {hasTeams ? ` · ${getTeamLabel(records.longestDayStreak.team, season)}` : ""}
                  </div>
                </button>
              )}

              {records.closestRivalry && (
                <div className="bg-[var(--bg)] p-3.5 text-left">
                  <div className="text-[11px] text-[var(--text-subtle)]">Closest finish</div>
                  <div className="font-display mt-1 text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                    {formatEffort(records.closestRivalry.gap)}
                  </div>
                  <div className="mt-1 truncate text-[11.5px] text-[var(--text-muted)]">
                    {records.closestRivalry.a1.name} vs {records.closestRivalry.a2.name}
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* 5. Monthly Team Winners (matches MatchupsView gap-px grid) */}
          <section className="border-b border-[var(--border)] px-4 py-4 sm:px-6 sm:py-5">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex flex-wrap items-baseline gap-2">
                <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">
                  Monthly Team Winners
                </h2>
                <span className="text-xs text-[var(--text-subtle)]">
                  Click a month for details
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs font-semibold tabular-nums text-[var(--text)]">
                {Object.entries(teamMonthWins)
                  .sort((a, b) => b[1] - a[1])
                  .map(([team, count]) => (
                    <span key={team} className="inline-flex items-center gap-1.5">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: getTeamColor(team, isDark, season) }}
                      />
                      {team} {count}
                    </span>
                  ))}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-12">
              {monthlyResults.map((m) => {
                const color = m.winner ? getTeamColor(m.winner, isDark, season) : "transparent";
                const selected = selectedMonthNum === m.monthNum;
                return (
                  <button
                    key={m.month}
                    type="button"
                    disabled={!m.winner}
                    onClick={() =>
                      setSelectedMonthNum((cur) => (cur === m.monthNum ? null : m.monthNum))
                    }
                    className={`rounded-[3px] border px-2.5 py-2 text-left transition-colors disabled:opacity-40 ${
                      selected
                        ? "border-[var(--text)] bg-[var(--surface-hover)]"
                        : "border-[var(--border)] bg-[var(--bg)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)]"
                    }`}
                    style={{ borderTop: `3px solid ${color}` }}
                  >
                    <div className="text-[10.5px] font-medium text-[var(--text-subtle)]">
                      {m.monthLabel}
                    </div>
                    <div className="mt-0.5 truncate text-xs font-bold text-[var(--text)]">
                      {m.winner ?? "—"}
                    </div>
                    <div className="text-[10.5px] tabular-nums text-[var(--text-muted)]">
                      {m.winner ? `+${Math.round(m.margin)}` : ""}
                    </div>
                  </button>
                );
              })}
            </div>

            {activeMonthDetail && (
              <div className="mt-3 grid divide-y divide-[var(--border)] overflow-hidden rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg)] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                <div className="p-4">
                  <div className="text-xs font-semibold text-[var(--text-muted)]">
                    {activeMonthDetail.monthLabel} {year} score
                  </div>
                  <div className="mt-2.5 space-y-1.5 text-xs tabular-nums">
                    {activeMonthDetail.teamTotals.map((t) => (
                      <div key={t.team} className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-2 text-[var(--text-muted)]">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: getTeamColor(t.team, isDark, season) }}
                          />
                          {getTeamLabel(t.team, season)}
                        </span>
                        <span className="font-bold text-[var(--text)]">
                          {formatEffort(t.effort)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="p-4">
                  <div className="text-xs font-semibold text-[var(--text-muted)]">
                    Month totals
                  </div>
                  <div className="mt-2.5 space-y-1 text-xs tabular-nums text-[var(--text-muted)]">
                    <div>
                      Winner margin:{" "}
                      <strong className="text-[var(--text)]">
                        +{formatEffort(activeMonthDetail.margin)}
                      </strong>
                    </div>
                    <div>
                      Distance:{" "}
                      <strong className="text-[var(--text)]">
                        {Math.round(activeMonthDetail.totalKm).toLocaleString("en-US")} km
                      </strong>
                    </div>
                    <div>
                      Sessions:{" "}
                      <strong className="text-[var(--text)]">
                        {activeMonthDetail.totalSessions}
                      </strong>
                    </div>
                  </div>
                </div>
                <div className="p-4">
                  <div className="text-xs font-semibold text-[var(--text-muted)]">
                    Top athletes
                  </div>
                  <div className="mt-2.5 space-y-1.5 text-xs">
                    {activeMonthDetail.topAthletes.map((a, i) => (
                      <button
                        key={a.name}
                        type="button"
                        onClick={() => onOpenAthlete(a.name)}
                        className="flex w-full items-center justify-between gap-2 text-left hover:underline"
                      >
                        <span className="flex min-w-0 items-center gap-2 text-[var(--text)]">
                          <span className="w-3 text-[11px] tabular-nums text-[var(--text-subtle)]">
                            {i + 1}
                          </span>
                          <AthleteAvatar
                            name={a.name}
                            color={getTeamColor(a.team, isDark, season)}
                            size="sm"
                          />
                          <span className="truncate font-semibold">{a.name}</span>
                        </span>
                        <span className="shrink-0 font-bold tabular-nums text-[var(--text)]">
                          {formatEffort(a.effort)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* 6. Monthly Volume & Effort by Sport — flush 2-col split */}
          <section className="grid grid-cols-1 divide-y divide-[var(--border)] border-b border-[var(--border)] lg:grid-cols-2 lg:divide-x lg:divide-y-0">
            <div className="px-4 py-4 sm:px-6 sm:py-5">
              <h2 className="mb-2 text-sm font-bold tracking-tight text-[var(--text)]">
                Monthly Effort
              </h2>
              <EChart option={monthlyVolOption} height={280} isDark={isDark} />
            </div>
            <div className="px-4 py-4 sm:px-6 sm:py-5">
              <h2 className="mb-2 text-sm font-bold tracking-tight text-[var(--text)]">
                Effort by Sport (% of Team)
              </h2>
              <EChart option={sportOption} height={280} isDark={isDark} />
            </div>
          </section>

          {/* 7. Cumulative Rank Progression */}
          <section className="space-y-3 border-b border-[var(--border)] px-4 py-4 sm:px-6 sm:py-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-baseline gap-2">
                <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">
                  Cumulative Rank Progression
                </h2>
                <span className="text-xs text-[var(--text-subtle)]">
                  Click a point for profile
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {["All", ...season.teams.map((t) => t.id)].map((opt) => {
                  const active = bumpFilter === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setBumpFilter(opt)}
                      className={`rounded-[3px] border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                        active
                          ? "border-[var(--text)] bg-[var(--text)] text-[var(--bg)]"
                          : "border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
                      }`}
                    >
                      {opt === "All" ? "All" : getTeamLabel(opt, season)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {rankHistory.athletes.map((a, idx) => {
                const color = ATHLETE_PALETTE[idx % ATHLETE_PALETTE.length];
                const active = bumpFilter === a.name;
                return (
                  <button
                    key={a.name}
                    type="button"
                    onClick={() => setBumpFilter((cur) => (cur === a.name ? "All" : a.name))}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-[3px] border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      active
                        ? "border-[var(--text)] bg-[var(--text)] font-semibold text-[var(--bg)]"
                        : "border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
                    }`}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                    {a.name}
                  </button>
                );
              })}
            </div>

            <EChart
              option={rankBumpOption}
              height={Math.max(320, rankHistory.athletes.length * 30)}
              isDark={isDark}
              onPointClick={(p) => {
                if (p.seriesName) onOpenAthlete(p.seriesName);
              }}
            />
          </section>

          {/* 8. In Context */}
          <section className="space-y-4 px-4 py-5 sm:px-6">
            <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">In Context</h2>
            <JourneyMap
              milestones={journey}
              isDark={isDark}
              focusTarget={focusedStop}
              onResetFocus={() => setFocusedStop(null)}
            />

            {/* Interactive 5-stop Route Milestone Bar */}
            <div className="overflow-hidden rounded-[4px] border border-[var(--border)] bg-[var(--bg)]/45">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="text-xs font-semibold text-[var(--text)]">
                    Distance milestones
                  </span>
                  <span className="text-[11px] text-[var(--text-subtle)]">
                    Click a stop to zoom
                  </span>
                </div>
                <div className="flex items-center gap-2 text-xs tabular-nums">
                  <span className="rounded-[2px] bg-[var(--accent-sky)]/15 px-2 py-0.5 text-[11px] font-bold text-[var(--accent-sky)]">
                    {Math.round(totalKm).toLocaleString("en-US")} km
                  </span>
                  <span className="text-[var(--text-muted)]">
                    {Math.min(100, pinPct).toFixed(1)}% to{" "}
                    {routeStops[routeStops.length - 1]?.name}
                  </span>
                </div>
              </div>

              <div className="mx-4 mb-3.5 h-1.5 bg-[var(--surface-subtle)]">
                <div
                  className="h-full transition-all duration-500"
                  style={{
                    width: `${pinPct}%`,
                    backgroundColor: isDark ? "#38bdf8" : "#0284c7",
                  }}
                />
              </div>

              <div className="grid grid-cols-2 gap-px border-t border-[var(--border)] bg-[var(--border)] sm:grid-cols-5">
                {routeStops.map((stop) => {
                  const reachedStop = totalKm >= stop.km;
                  const crossDate = crossingDates[stop.name];
                  const isFocused = focusedStop?.name === stop.name;
                  return (
                    <button
                      key={stop.name}
                      type="button"
                      onClick={() =>
                        setFocusedStop((cur) =>
                          cur?.name === stop.name
                            ? null
                            : { name: stop.name, lon: stop.lon, lat: stop.lat },
                        )
                      }
                      className={`px-3 py-2.5 text-left transition-colors ${
                        isFocused
                          ? "bg-[var(--surface-hover)] ring-1 ring-inset ring-[var(--accent-sky)]"
                          : "bg-[var(--surface)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            reachedStop ? "bg-[var(--accent-sky)]" : "bg-zinc-500/40"
                          }`}
                        />
                        <span className="truncate text-xs font-semibold text-[var(--text)]">
                          {stop.name}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10.5px] tabular-nums text-[var(--text-subtle)]">
                        {stop.km.toLocaleString("en-US")} km
                        {crossDate
                          ? ` · ${formatDateDisplay(crossDate).replace(/, \d{4}$/, "")}`
                          : " · Ahead"}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <ScaleVisuals
              totalElevationM={totalElevationM}
              totalTimeMin={totalTimeMin}
              isDark={isDark}
            />
          </section>
        </>
      ) : (
        wrapped && (
          <div className="px-4 py-5 sm:px-6">
            <div className="mx-auto max-w-xl space-y-3">
              <div
                className="overflow-hidden rounded-[4px] border border-[var(--border)] bg-[var(--bg)]/40"
                style={{ borderTop: `3px solid ${getTeamColor(wrapped.team, isDark, season)}` }}
              >
                <div className="flex items-center justify-between gap-4 p-5 sm:p-6">
                  <div className="flex min-w-0 items-center gap-3.5">
                    <AthleteAvatar
                      name={wrapped.name}
                      color={getTeamColor(wrapped.team, isDark, season)}
                      size="lg"
                    />
                    <div className="min-w-0">
                      <div className="text-xs text-[var(--text-subtle)]">
                        {wrapped.year} recap
                      </div>
                      <h2 className="truncate text-2xl font-bold tracking-tight text-[var(--text)] sm:text-3xl">
                        {wrapped.name}
                      </h2>
                      <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                        {getTeamLabel(wrapped.team, season)} · {wrapped.teamSharePct.toFixed(1)}% of
                        team
                      </div>
                    </div>
                  </div>
                  <div
                    className="shrink-0 rounded-[3px] border px-2.5 py-1 text-xs font-bold tabular-nums text-[var(--text)]"
                    style={{ borderColor: getTeamColor(wrapped.team, isDark, season) }}
                  >
                    #{wrapped.rank} / {wrapped.totalAthletes}
                  </div>
                </div>

                {/* Primary 4-stat hairline strip */}
                <div className="grid grid-cols-2 divide-y divide-[var(--border)] border-y border-[var(--border)] bg-[var(--surface)] text-center sm:grid-cols-4 sm:divide-x sm:divide-y-0">
                  <div className="px-2 py-3">
                    <div className="text-[11px] text-[var(--text-subtle)]">Effort</div>
                    <div className="font-display mt-0.5 text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                      {formatEffort(wrapped.effort)}
                    </div>
                  </div>
                  <div className="px-2 py-3">
                    <div className="text-[11px] text-[var(--text-subtle)]">Distance</div>
                    <div className="font-display mt-0.5 text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                      {formatEffort(wrapped.distanceKm)} km
                    </div>
                  </div>
                  <div className="px-2 py-3">
                    <div className="text-[11px] text-[var(--text-subtle)]">Time</div>
                    <div className="font-display mt-0.5 text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                      {formatDuration(wrapped.timeMin)}
                    </div>
                  </div>
                  <div className="px-2 py-3">
                    <div className="text-[11px] text-[var(--text-subtle)]">Elevation</div>
                    <div className="font-display mt-0.5 text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                      +{Math.round(wrapped.elevationM).toLocaleString("en-US")} m
                    </div>
                  </div>
                </div>

                {/* Secondary 4-stat hairline strip */}
                <div className="grid grid-cols-2 divide-y divide-[var(--border)] border-b border-[var(--border)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
                  <div className="px-3 py-3">
                    <div className="text-[11px] text-[var(--text-subtle)]">Top sport</div>
                    <div className="mt-0.5 truncate text-xs font-bold text-[var(--text)]">
                      {wrapped.signatureSport
                        ? `${wrapped.signatureSport.type} (${Math.round(wrapped.signatureSport.sharePct)}%)`
                        : "—"}
                    </div>
                  </div>
                  <div className="px-3 py-3">
                    <div className="text-[11px] text-[var(--text-subtle)]">Best month</div>
                    <div className="mt-0.5 truncate text-xs font-bold tabular-nums text-[var(--text)]">
                      {wrapped.peakMonth
                        ? `${wrapped.peakMonth.monthLabel} (${formatEffort(wrapped.peakMonth.effort)})`
                        : "—"}
                    </div>
                  </div>
                  <div className="px-3 py-3">
                    <div className="text-[11px] text-[var(--text-subtle)]">Favorite day</div>
                    <div className="mt-0.5 truncate text-xs font-bold tabular-nums text-[var(--text)]">
                      {wrapped.favoriteDay
                        ? `${wrapped.favoriteDay.day} (${wrapped.favoriteDay.sessions})`
                        : "—"}
                    </div>
                  </div>
                  <div className="px-3 py-3">
                    <div className="text-[11px] text-[var(--text-subtle)]">Closest rival</div>
                    <div className="mt-0.5 truncate text-xs font-bold tabular-nums text-[var(--text)]">
                      {wrapped.closestRival
                        ? `${wrapped.closestRival.name} (${wrapped.closestRival.gap >= 0 ? "+" : "-"}${formatEffort(Math.abs(wrapped.closestRival.gap))})`
                        : "—"}
                    </div>
                  </div>
                </div>

                <div className="p-5 sm:p-6">
                  <div className="mb-1 text-xs font-semibold text-[var(--text-muted)]">
                    Monthly effort
                  </div>
                  <EChart
                    key={activeAthlete}
                    option={personalMonthlyOption}
                    height={148}
                    isDark={isDark}
                  />

                  <div className="mt-4">
                    <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--text-subtle)]">
                      <span>Weekly activity</span>
                      <span className="tabular-nums">W1–W{wrapped.weeklyEffort.length}</span>
                    </div>
                    {(() => {
                      const maxWk = Math.max(...wrapped.weeklyEffort, 1);
                      const teamColor = getTeamColor(wrapped.team, isDark, season);
                      const idleColor = isDark ? "#1a1a1f" : "#efeff2";
                      return (
                        <div
                          className="grid gap-[2px]"
                          style={{
                            gridTemplateColumns: `repeat(${wrapped.weeklyEffort.length}, minmax(0, 1fr))`,
                          }}
                          role="img"
                          aria-label="52-week effort fingerprint"
                        >
                          {wrapped.weeklyEffort.map((eff, idx) => {
                            const opacity =
                              eff <= 0 ? 1 : Math.max(0.24, Math.min(1, eff / maxWk));
                            return (
                              <div
                                key={idx}
                                title={`Week ${idx + 1}: ${eff.toFixed(1)} effort`}
                                className="h-3.5 rounded-[1px]"
                                style={{
                                  backgroundColor: eff <= 0 ? idleColor : teamColor,
                                  opacity,
                                }}
                              />
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>

                  <div className="mt-5 grid grid-cols-3 divide-x divide-[var(--border)] border-t border-[var(--border)] pt-4 text-center">
                    <div>
                      <div className="text-[11px] text-[var(--text-subtle)]">Sessions</div>
                      <div className="font-display mt-0.5 text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                        {wrapped.sessions}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[var(--text-subtle)]">Active days</div>
                      <div className="font-display mt-0.5 text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                        {wrapped.activeDays}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[var(--text-subtle)]">Active weeks</div>
                      <div className="font-display mt-0.5 text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                        {wrapped.activeWeeks} / 52
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleCopySummary}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-[3px] bg-[var(--text)] px-4 text-xs font-semibold text-[var(--bg)] transition-opacity hover:opacity-90"
                >
                  {copiedSummary ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedSummary ? "Copied!" : "Copy Summary"}
                </button>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-[3px] border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-xs font-semibold text-[var(--text)] transition-colors hover:bg-[var(--surface-subtle)]"
                >
                  {copiedLink ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Link2 className="h-3.5 w-3.5" />
                  )}
                  {copiedLink ? "Link copied" : "Copy Direct Link"}
                </button>
              </div>
            </div>
          </div>
        )
      )}
    </div>
  );
}
