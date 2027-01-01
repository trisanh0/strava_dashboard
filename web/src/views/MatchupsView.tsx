import { useMemo, useState } from "react";
import type * as echarts from "echarts";
import { AthleteAvatar } from "../components/AthleteAvatar";
import { EChart, chartThemeColors } from "../components/EChart";
import { EmptyState, SegmentedControl, Select } from "../components/ui";
import type { Activity } from "../lib/data";
import {
  computeCumulativeRace,
  computeH2HMonthlyRecord,
  computeH2HSportComparison,
  computeMatchupLeadStats,
  computeSeasonRecords,
  computeStandings,
  findNearestOppositeTeamRival,
  formatDateDisplay,
  formatDuration,
  formatEffort,
  formatMonthShort,
  splitDivergingSeries,
} from "../lib/metrics";
import { type SeasonConfig, getTeamColor, isTeamSeason } from "../lib/seasons";

interface MatchupsViewProps {
  yearActivities: Activity[];
  season: SeasonConfig;
  athlete1: string;
  athlete2: string;
  me?: string | null;
  onChangeAthletes: (a1: string, a2: string) => void;
  onOpenAthlete: (athlete: string) => void;
  isDark: boolean;
}

function chooseContrastPair(
  team1: string,
  team2: string,
  isDark: boolean,
  season: SeasonConfig,
): [string, string] {
  if (team1 !== team2) {
    return [getTeamColor(team1, isDark, season), getTeamColor(team2, isDark, season)];
  }
  const base = getTeamColor(team1, isDark, season);
  const rose = isDark ? "#f43f5e" : "#e11d48";
  const violet = isDark ? "#a78bfa" : "#7c3aed";
  const alt = !isTeamSeason(season) || season.teams[1]?.id === team1 ? rose : violet;
  return [base, alt.toLowerCase() === base.toLowerCase() ? rose : alt];
}

export function MatchupsView({
  yearActivities,
  season,
  athlete1,
  athlete2,
  me = null,
  onChangeAthletes,
  onOpenAthlete,
  isDark,
}: MatchupsViewProps) {
  const [chartMode, setChartMode] = useState<"race" | "gap">("gap");
  const tc = chartThemeColors(isDark);

  const standings = useMemo(() => computeStandings(yearActivities), [yearActivities]);
  const records = useMemo(() => computeSeasonRecords(yearActivities), [yearActivities]);

  const a1 = useMemo(() => {
    if (athlete1 && standings.some((s) => s.name === athlete1)) return athlete1;
    if (me && standings.some((s) => s.name === me)) return me;
    return standings[0]?.name ?? "";
  }, [athlete1, me, standings]);
  const a2 = useMemo(() => {
    if (athlete2 && athlete2 !== a1 && standings.some((s) => s.name === athlete2)) {
      return athlete2;
    }
    if (!athlete1 && !athlete2 && me && a1 === me) {
      const opp = findNearestOppositeTeamRival(yearActivities, me);
      if (opp && opp !== a1) return opp;
    }
    return standings.find((s) => s.name !== a1)?.name ?? a1;
  }, [athlete1, athlete2, me, a1, standings, yearActivities]);

  const row1 = standings.find((s) => s.name === a1);
  const row2 = standings.find((s) => s.name === a2);

  const teamAId = season.teams[0]?.id ?? "";
  const teamBId = season.teams[1]?.id ?? "";
  const [color1, color2] = chooseContrastPair(
    row1?.team ?? teamBId,
    row2?.team ?? teamAId,
    isDark,
    season,
  );

  const presets = useMemo(() => {
    const list: Array<{ label: string; a1: string; a2: string; sub: string }> = [];
    const seen = new Set<string>();
    const addPreset = (label: string, p1: string, p2: string, sub: string) => {
      const key = [p1, p2].sort().join("|");
      if (p1 === p2 || seen.has(key)) return;
      seen.add(key);
      list.push({ label, a1: p1, a2: p2, sub });
    };

    if (me) {
      const myIdx = standings.findIndex((s) => s.name === me);
      if (myIdx > 0) {
        const ahead = standings[myIdx - 1];
        addPreset(
          `You vs ${ahead.name}`,
          me,
          ahead.name,
          `${formatEffort(ahead.effort - standings[myIdx].effort)} behind`,
        );
      } else if (myIdx === 0 && standings.length > 1) {
        const second = standings[1];
        addPreset(
          `You vs ${second.name}`,
          me,
          second.name,
          `+${formatEffort(standings[0].effort - second.effort)} ahead`,
        );
      }
    }

    if (standings.length >= 2) {
      addPreset(
        "Top Two",
        standings[0].name,
        standings[1].name,
        `${standings[0].name} vs ${standings[1].name}`,
      );
    }
    if (records.closestRivalry) {
      addPreset(
        "Closest",
        records.closestRivalry.a1.name,
        records.closestRivalry.a2.name,
        `${formatEffort(records.closestRivalry.gap)} gap`,
      );
    }
    if (
      teamAId &&
      teamBId &&
      standings.some((s) => s.name === teamAId) &&
      standings.some((s) => s.name === teamBId)
    ) {
      addPreset("Captains", teamAId, teamBId, `${teamAId} vs ${teamBId}`);
    }
    if (standings.length >= 4) {
      addPreset(
        "3rd vs 4th",
        standings[2].name,
        standings[3].name,
        `${standings[2].name} vs ${standings[3].name}`,
      );
    }
    return list;
  }, [standings, records, me, teamAId, teamBId]);

  const dateBounds = useMemo(() => {
    if (yearActivities.length === 0) return { start: season.start, end: season.end };
    return {
      start: yearActivities.reduce((m, a) => (a.dateStr < m ? a.dateStr : m), yearActivities[0].dateStr),
      end: yearActivities.reduce((m, a) => (a.dateStr > m ? a.dateStr : m), yearActivities[0].dateStr),
    };
  }, [yearActivities]);

  const monthly = useMemo(
    () => computeH2HMonthlyRecord(yearActivities, a1, a2),
    [yearActivities, a1, a2],
  );

  const raceData = useMemo(
    () => computeCumulativeRace(yearActivities, "name", [a1, a2], dateBounds.start, dateBounds.end),
    [yearActivities, a1, a2, dateBounds],
  );

  const sportCompare = useMemo(
    () => computeH2HSportComparison(yearActivities, a1, a2),
    [yearActivities, a1, a2],
  );

  const leadStats = useMemo(
    () => computeMatchupLeadStats(raceData.dates, raceData.series[a1] ?? [], raceData.series[a2] ?? []),
    [raceData, a1, a2],
  );

  const raceOption = useMemo<echarts.EChartsOption>(() => {
    const monthTick = (val: string) => {
      const [, m, d] = val.split("-").map(Number);
      return d === 1 ? formatMonthShort(m) : "";
    };

    const s1 = raceData.series[a1] ?? [];
    const s2 = raceData.series[a2] ?? [];

    if (chartMode === "race") {
      return {
        tooltip: {
          trigger: "axis",
          backgroundColor: tc.tooltipBg,
          borderColor: tc.tooltipBorder,
          textStyle: { color: tc.tooltipText, fontSize: 12 },
          formatter: (params: unknown) => {
            const arr = Array.isArray(params)
              ? (params as Array<{ axisValue: string; seriesName: string; data: number }>)
              : [];
            if (arr.length === 0) return "";
            const header = `<strong>${formatDateDisplay(arr[0].axisValue)}</strong>`;
            if (arr.length === 1) return `${header}<br/>${arr[0].seriesName}: ${formatEffort(arr[0].data)}`;
            const gap = Math.abs(arr[0].data - arr[1].data);
            return `${header}<br/>${arr[0].seriesName}: ${formatEffort(arr[0].data)}<br/>${arr[1].seriesName}: ${formatEffort(arr[1].data)}<br/>Gap: ${formatEffort(gap)}`;
          },
        },
        legend: {
          top: 0,
          left: 0,
          textStyle: { color: tc.muted, fontSize: 11 },
        },
        grid: { left: 8, right: 16, top: 34, bottom: 24, containLabel: true },
        xAxis: {
          type: "category",
          data: raceData.dates,
          boundaryGap: false,
          axisLine: { lineStyle: { color: tc.axisLine } },
          axisTick: { show: false },
          axisLabel: { color: tc.muted, fontSize: 10, interval: 0, formatter: monthTick },
        },
        yAxis: {
          type: "value",
          splitLine: { lineStyle: { color: tc.grid } },
          axisLabel: { color: tc.muted, fontSize: 10 },
        },
        series: [
          {
            name: a1,
            type: "line",
            smooth: 0.25,
            showSymbol: false,
            lineStyle: { width: 2.3, color: color1 },
            itemStyle: { color: color1 },
            data: s1,
          },
          {
            name: a2,
            type: "line",
            smooth: 0.25,
            showSymbol: false,
            lineStyle: { width: 2.3, color: color2 },
            itemStyle: { color: color2 },
            data: s2,
          },
        ],
      };
    }

    const diff = s1.map((v, i) => Number((v - (s2[i] ?? 0)).toFixed(2)));
    const absMax = Math.max(...diff.map((d) => Math.abs(d)), 20);
    const yBound = Math.max(50, Math.ceil(absMax / 50) * 50);
    const { pos, neg } = splitDivergingSeries(diff);

    const monthIndices = new Map<number, string>();
    raceData.dates.forEach((dateStr, idx) => {
      const [, m, d] = dateStr.split("-").map(Number);
      if (d === 1) monthIndices.set(idx, formatMonthShort(m));
    });

    return {
      tooltip: {
        trigger: "axis",
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const arr = Array.isArray(params)
            ? (params as Array<{ value?: [number, number | null] }>)
            : [];
          const xRaw = arr[0]?.value?.[0];
          if (typeof xRaw !== "number") return "";
          const idx = Math.max(0, Math.min(raceData.dates.length - 1, Math.round(xRaw)));
          const d = diff[idx] ?? 0;
          const leader = d >= 0 ? a1 : a2;
          return `<strong>${formatDateDisplay(raceData.dates[idx])}</strong><br/>${leader} leads by <strong>+${formatEffort(Math.abs(d))}</strong><br/>${a1}: ${formatEffort(s1[idx] ?? 0)} · ${a2}: ${formatEffort(s2[idx] ?? 0)}`;
        },
      },
      grid: { left: 8, right: 16, top: 18, bottom: 24, containLabel: true },
      xAxis: {
        type: "value",
        min: 0,
        max: Math.max(1, raceData.dates.length - 1),
        interval: 1,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
        axisLabel: {
          color: tc.muted,
          fontSize: 10,
          showMinLabel: true,
          hideOverlap: true,
          formatter: (val: number) => monthIndices.get(Math.round(val)) ?? "",
        },
      },
      yAxis: {
        type: "value",
        min: -yBound,
        max: yBound,
        interval: yBound / 2,
        splitLine: { lineStyle: { color: tc.grid } },
        axisLabel: {
          color: tc.muted,
          fontSize: 10,
          formatter: (v: number) => (v === 0 ? "0" : v > 0 ? `+${v}` : String(v)),
        },
      },
      series: [
        {
          name: `${a1} lead`,
          type: "line",
          showSymbol: false,
          connectNulls: false,
          lineStyle: { width: 2, color: color1 },
          itemStyle: { color: color1 },
          areaStyle: { color: color1, opacity: isDark ? 0.2 : 0.14, origin: 0 },
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: tc.axisLine, width: 1 },
            label: { show: false },
            data: [{ yAxis: 0 }],
          },
          data: pos,
        },
        {
          name: `${a2} lead`,
          type: "line",
          showSymbol: false,
          connectNulls: false,
          lineStyle: { width: 2, color: color2 },
          itemStyle: { color: color2 },
          areaStyle: { color: color2, opacity: isDark ? 0.2 : 0.14, origin: 0 },
          data: neg,
        },
      ],
    };
  }, [raceData, chartMode, a1, a2, color1, color2, tc, isDark]);

  const butterflyOption = useMemo<echarts.EChartsOption>(() => {
    const rev = [...sportCompare].reverse();
    const maxVal = Math.max(
      ...rev.flatMap((r) => [r.a1Effort, r.a2Effort]),
      10,
    );
    const bound = Math.ceil(maxVal / 20) * 20;

    return {
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const arr = Array.isArray(params) ? (params as Array<{ seriesName: string; value: number; axisValue: string }>) : [];
          if (arr.length === 0) return "";
          const lines = [`<strong>${arr[0].axisValue}</strong>`];
          for (const p of arr) {
            lines.push(`${p.seriesName}: <strong>${formatEffort(Math.abs(p.value))}</strong>`);
          }
          return lines.join("<br/>");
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
      grid: { left: 8, right: 12, top: 34, bottom: 16, containLabel: true },
      xAxis: {
        type: "value",
        min: -bound,
        max: bound,
        splitLine: { lineStyle: { color: tc.grid } },
        axisLabel: {
          color: tc.muted,
          fontSize: 10,
          formatter: (v: number) => String(Math.abs(v)),
        },
      },
      yAxis: {
        type: "category",
        data: rev.map((r) => r.sport),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: tc.text, fontSize: 11 },
      },
      series: [
        {
          name: a1,
          type: "bar",
          stack: "butterfly",
          barMaxWidth: 18,
          itemStyle: { color: color1, borderRadius: [3, 0, 0, 3] },
          data: rev.map((r) => Number((-r.a1Effort).toFixed(1))),
        },
        {
          name: a2,
          type: "bar",
          stack: "butterfly",
          barMaxWidth: 18,
          itemStyle: { color: color2, borderRadius: [0, 3, 3, 0] },
          data: rev.map((r) => Number(r.a2Effort.toFixed(1))),
        },
      ],
    };
  }, [sportCompare, a1, a2, color1, color2, tc]);

  if (standings.length < 2 || !row1 || !row2) {
    return <EmptyState message="Need at least two athletes with activity data to compare." />;
  }

  const diff = row1.effort - row2.effort;
  const leaderText =
    Math.abs(diff) < 0.05
      ? "Dead even"
      : diff > 0
        ? `${a1} +${formatEffort(diff)}`
        : `${a2} +${formatEffort(Math.abs(diff))}`;

  const compareRows = [
    { label: "Effort", v1: formatEffort(row1.effort), v2: formatEffort(row2.effort), win1: row1.effort > row2.effort, win2: row2.effort > row1.effort },
    { label: "Distance", v1: `${formatEffort(row1.distanceKm)} km`, v2: `${formatEffort(row2.distanceKm)} km`, win1: row1.distanceKm > row2.distanceKm, win2: row2.distanceKm > row1.distanceKm },
    { label: "Moving Time", v1: formatDuration(row1.timeMin), v2: formatDuration(row2.timeMin), win1: row1.timeMin > row2.timeMin, win2: row2.timeMin > row1.timeMin },
    { label: "Elevation", v1: `+${Math.round(row1.elevationM).toLocaleString("en-US")} m`, v2: `+${Math.round(row2.elevationM).toLocaleString("en-US")} m`, win1: row1.elevationM > row2.elevationM, win2: row2.elevationM > row1.elevationM },
    { label: "Sessions", v1: String(row1.sessions), v2: String(row2.sessions), win1: row1.sessions > row2.sessions, win2: row2.sessions > row1.sessions },
    {
      label: "Avg Effort / Session",
      v1: (row1.effort / Math.max(1, row1.sessions)).toFixed(2),
      v2: (row2.effort / Math.max(1, row2.sessions)).toFixed(2),
      win1: row1.effort / Math.max(1, row1.sessions) > row2.effort / Math.max(1, row2.sessions),
      win2: row2.effort / Math.max(1, row2.sessions) > row1.effort / Math.max(1, row1.sessions),
    },
    {
      label: "Avg Distance / Session",
      v1: `${(row1.distanceKm / Math.max(1, row1.sessions)).toFixed(2)} km`,
      v2: `${(row2.distanceKm / Math.max(1, row2.sessions)).toFixed(2)} km`,
      win1: row1.distanceKm / Math.max(1, row1.sessions) > row2.distanceKm / Math.max(1, row2.sessions),
      win2: row2.distanceKm / Math.max(1, row2.sessions) > row1.distanceKm / Math.max(1, row1.sessions),
    },
  ];

  return (
    <div className="border-b border-[var(--border)] bg-[var(--surface)] lg:border-x">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-4 sm:px-6">
        <h1 className="text-xl font-bold tracking-tight text-[var(--text)] sm:text-2xl">
          Head-to-Head
        </h1>

        <div className="flex flex-wrap gap-1.5">
          {presets.map((p) => {
            const active =
              (a1 === p.a1 && a2 === p.a2) || (a1 === p.a2 && a2 === p.a1);
            return (
              <button
                key={p.label}
                type="button"
                onClick={() => onChangeAthletes(p.a1, p.a2)}
                className={`rounded-[3px] border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  active
                    ? "border-[var(--text)] bg-[var(--text)] text-[var(--bg)]"
                    : "border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
                }`}
                title={p.sub}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Hero Matchup Scoreboard */}
      <div className="border-b border-[var(--border)] px-4 py-5 sm:px-6 sm:py-6">
        <div className="grid items-center gap-5 md:grid-cols-3">
          <div className="min-w-0">
            <Select
              ariaLabel="Select athlete 1"
              value={a1}
              onChange={(val) => onChangeAthletes(val, val === a2 ? a1 : a2)}
              dotColor={color1}
              className="w-full"
              options={standings.map((s) => ({
                value: s.name,
                label: `#${s.rank} ${s.name}`,
              }))}
            />
            <button
              type="button"
              onClick={() => onOpenAthlete(a1)}
              className="mt-3 flex items-center gap-3 text-left"
            >
              <AthleteAvatar name={a1} color={color1} size="lg" />
              <div>
                <div className="font-display text-4xl font-extrabold leading-none tracking-tight tabular-nums text-[var(--text)] sm:text-5xl">
                  {formatEffort(row1.effort)}
                </div>
                <div className="mt-0.5 text-[11px] font-medium text-[var(--text-subtle)] hover:underline">
                  View profile
                </div>
              </div>
            </button>
          </div>

          <div className="text-center">
            <div className="text-[11px] text-[var(--text-subtle)]">Effort lead</div>
            <div
              className="mt-1 inline-flex items-center gap-2 rounded-[3px] border px-3 py-1.5 text-sm font-bold tabular-nums"
              style={{
                borderColor: `${diff >= 0 ? color1 : color2}66`,
                backgroundColor: `${diff >= 0 ? color1 : color2}16`,
              }}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: Math.abs(diff) < 0.05 ? "#71717a" : diff > 0 ? color1 : color2 }}
              />
              {leaderText}
            </div>
            <div className="mt-1.5 text-xs tabular-nums text-[var(--text-muted)]">
              Months {monthly.wins1}–{monthly.wins2}
              {monthly.ties > 0 ? ` (${monthly.ties} tied)` : ""}
            </div>
          </div>

          <div className="min-w-0 md:text-right">
            <Select
              ariaLabel="Select athlete 2"
              value={a2}
              onChange={(val) => onChangeAthletes(val === a1 ? a2 : a1, val)}
              dotColor={color2}
              className="w-full"
              options={standings.map((s) => ({
                value: s.name,
                label: `#${s.rank} ${s.name}`,
              }))}
            />
            <button
              type="button"
              onClick={() => onOpenAthlete(a2)}
              className="mt-3 flex items-center gap-3 text-left md:ml-auto md:flex-row-reverse md:text-right"
            >
              <AthleteAvatar name={a2} color={color2} size="lg" />
              <div>
                <div className="font-display text-4xl font-extrabold leading-none tracking-tight tabular-nums text-[var(--text)] sm:text-5xl">
                  {formatEffort(row2.effort)}
                </div>
                <div className="mt-0.5 text-[11px] font-medium text-[var(--text-subtle)] hover:underline">
                  View profile
                </div>
              </div>
            </button>
          </div>
        </div>
      </div>

      {/* Gap / Race Chart */}
      <div className="border-b border-[var(--border)] px-4 py-4 sm:px-6 sm:py-5">
        <div className="mb-3 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">
              {chartMode === "gap" ? "Effort Gap" : "Cumulative Effort Race"}
            </h2>
            <SegmentedControl
              value={chartMode}
              onChange={setChartMode}
              options={[
                { value: "gap", label: "Lead Gap" },
                { value: "race", label: "Cumulative" },
              ]}
            />
          </div>
          <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs tabular-nums text-[var(--text-muted)]">
            {leadStats.peakA1Lead && (
              <span>
                Peak {a1} lead:{" "}
                <strong className="text-[var(--text)]">
                  +{formatEffort(leadStats.peakA1Lead.margin)}
                </strong>{" "}
                ({formatDateDisplay(leadStats.peakA1Lead.dateStr)})
              </span>
            )}
            {leadStats.peakA2Lead && (
              <span>
                Peak {a2} lead:{" "}
                <strong className="text-[var(--text)]">
                  +{formatEffort(leadStats.peakA2Lead.margin)}
                </strong>{" "}
                ({formatDateDisplay(leadStats.peakA2Lead.dateStr)})
              </span>
            )}
            <span>
              <strong className="text-[var(--text)]">{leadStats.leadChanges}</strong>{" "}
              {leadStats.leadChanges === 1 ? "lead change" : "lead changes"}
            </span>
          </p>
        </div>
        <EChart option={raceOption} height={290} isDark={isDark} />
      </div>

      {/* 12-Month Scorestrip */}
      <div className="border-b border-[var(--border)] px-4 py-4 sm:px-6 sm:py-5">
        <h2 className="mb-3 text-sm font-bold tracking-tight text-[var(--text)]">Monthly Results</h2>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-12">
          {monthly.months.map((m) => {
            const border =
              m.winner === a1 ? color1 : m.winner === a2 ? color2 : "rgba(113,113,122,0.35)";
            const margin = Math.abs(m.a1Effort - m.a2Effort);
            return (
              <div
                key={m.month}
                className="rounded-[3px] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2"
                style={{ borderTop: `3px solid ${border}` }}
              >
                <div className="text-[10.5px] font-medium text-[var(--text-subtle)]">
                  {m.monthLabel}
                </div>
                <div className="mt-0.5 truncate text-xs font-bold text-[var(--text)]">
                  {m.winner}
                </div>
                <div className="text-[10.5px] tabular-nums text-[var(--text-muted)]">
                  {m.winner === "Tie" ? "0" : `+${Math.round(margin)}`}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom flush split: Butterfly + Tale of the Tape */}
      <div className="grid grid-cols-1 divide-y divide-[var(--border)] lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        <div className="px-4 py-4 sm:px-6 sm:py-5">
          <h2 className="mb-2 text-sm font-bold tracking-tight text-[var(--text)]">
            Effort by Sport
          </h2>
          {sportCompare.length === 0 ? (
            <EmptyState message="No positive-effort sports logged." />
          ) : (
            <EChart
              option={butterflyOption}
              height={Math.max(220, sportCompare.length * 40)}
              isDark={isDark}
            />
          )}
        </div>

        <div className="overflow-x-auto px-4 py-4 sm:px-6 sm:py-5">
          <h2 className="mb-3 text-sm font-bold tracking-tight text-[var(--text)]">
            Totals &amp; Averages
          </h2>
          <table className="w-full min-w-[300px] text-xs">
            <thead>
              <tr className="border-b border-[var(--border)] text-[11px] font-semibold text-[var(--text-subtle)]">
                <th className="py-2 text-right" style={{ color: color1 }}>
                  {a1}
                </th>
                <th className="px-4 py-2 text-center">Metric</th>
                <th className="py-2 text-left" style={{ color: color2 }}>
                  {a2}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {compareRows.map((r) => (
                <tr key={r.label}>
                  <td
                    className={`py-2.5 text-right tabular-nums ${
                      r.win1 ? "font-bold text-[var(--text)]" : "text-[var(--text-muted)]"
                    }`}
                  >
                    {r.v1}
                  </td>
                  <td className="px-4 py-2.5 text-center text-[var(--text-subtle)]">{r.label}</td>
                  <td
                    className={`py-2.5 text-left tabular-nums ${
                      r.win2 ? "font-bold text-[var(--text)]" : "text-[var(--text-muted)]"
                    }`}
                  >
                    {r.v2}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
