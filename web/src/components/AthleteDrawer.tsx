import { useEffect, useMemo } from "react";
import { ArrowRightLeft, CreditCard, X } from "lucide-react";
import type * as echarts from "echarts";
import { EChart, chartThemeColors } from "./EChart";
import type { Activity } from "../lib/data";
import {
  computeAthleteDossier,
  formatDateDisplay,
  formatDuration,
  formatEffort,
} from "../lib/metrics";
import { type SeasonConfig, getTeamColor, getTeamLabel } from "../lib/seasons";

interface AthleteDrawerProps {
  athlete: string | null;
  yearActivities: Activity[];
  season: SeasonConfig;
  todayStr: string;
  isDark: boolean;
  onClose: () => void;
  onOpenCard: (athlete: string) => void;
  onCompare: (a1: string, a2: string) => void;
}

export function AthleteDrawer({
  athlete,
  yearActivities,
  season,
  todayStr,
  isDark,
  onClose,
  onOpenCard,
  onCompare,
}: AthleteDrawerProps) {
  const tc = chartThemeColors(isDark);

  useEffect(() => {
    if (!athlete) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [athlete, onClose]);

  const dossier = useMemo(
    () => (athlete ? computeAthleteDossier(yearActivities, athlete, todayStr, season) : null),
    [athlete, yearActivities, todayStr, season],
  );

  const chartOption = useMemo<echarts.EChartsOption>(() => {
    if (!dossier) return {};
    const teamColor = getTeamColor(dossier.standing.team, isDark, season);
    const maxVal = Math.max(...dossier.monthlyEffort.map((m) => m.effort), 1);
    return {
      animation: false,
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.tooltipText, fontSize: 11 },
        valueFormatter: (v) => `${formatEffort(Number(v))} effort`,
      },
      grid: { left: 2, right: 2, top: 10, bottom: 20 },
      xAxis: {
        type: "category",
        data: dossier.monthlyEffort.map((m) => m.monthLabel),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: tc.muted, fontSize: 9.5, interval: 1 },
      },
      yAxis: { type: "value", show: false, max: maxVal * 1.15 },
      series: [
        {
          type: "bar",
          barMaxWidth: 20,
          data: dossier.monthlyEffort.map((m) => ({
            value: Number(m.effort.toFixed(1)),
            itemStyle: {
              color: teamColor,
              opacity: m.effort === maxVal && maxVal > 0 ? 1 : isDark ? 0.45 : 0.38,
              borderRadius: [3, 3, 0, 0],
            },
          })),
        },
      ],
    };
  }, [dossier, tc, isDark, season]);

  if (!athlete || !dossier) return null;

  const teamColor = getTeamColor(dossier.standing.team, isDark, season);

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={`${dossier.standing.name} profile`}>
      <div className="fixed inset-0 bg-black/55" onClick={onClose} aria-hidden="true" />
      <aside
        className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-[var(--border)] bg-[var(--surface)] shadow-2xl"
        style={{ borderTop: `3px solid ${teamColor}` }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border)] px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-mono-num text-xs font-medium text-[var(--text-subtle)]">
                #{String(dossier.standing.rank).padStart(2, "0")} / {dossier.totalAthletes}
              </span>
              <span className="text-[var(--border-strong)]">|</span>
              <span className="text-xs text-[var(--text-muted)]">
                {getTeamLabel(dossier.standing.team, season)} · {dossier.teamSharePct.toFixed(1)}% share
              </span>
            </div>
            <h2 className="mt-1 truncate text-2xl font-bold tracking-tight text-[var(--text)]">
              {dossier.standing.name}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close athlete profile"
            className="rounded-md p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {/* KPIs */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5">
              <div className="font-mono-num text-[9.5px] uppercase tracking-wider text-[var(--text-subtle)]">Effort</div>
              <div className="mt-0.5 whitespace-nowrap text-sm font-bold tabular-nums text-[var(--text)] sm:text-[15px]">
                {formatEffort(dossier.standing.effort)}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5">
              <div className="font-mono-num text-[9.5px] uppercase tracking-wider text-[var(--text-subtle)]">Distance</div>
              <div className="mt-0.5 whitespace-nowrap text-sm font-bold tabular-nums text-[var(--text)] sm:text-[15px]">
                {Math.round(dossier.standing.distanceKm).toLocaleString("en-US")} km
              </div>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5">
              <div className="font-mono-num text-[9.5px] uppercase tracking-wider text-[var(--text-subtle)]">Time</div>
              <div className="mt-0.5 whitespace-nowrap text-sm font-bold tabular-nums text-[var(--text)] sm:text-[15px]">
                {formatDuration(dossier.standing.timeMin)}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5">
              <div className="font-mono-num text-[9.5px] uppercase tracking-wider text-[var(--text-subtle)]">Elev</div>
              <div className="mt-0.5 whitespace-nowrap text-sm font-bold tabular-nums text-[var(--text)] sm:text-[15px]">
                {Math.round(dossier.standing.elevationM).toLocaleString("en-US")} m
              </div>
            </div>
          </div>

          {/* Consistency strip */}
          <div className="grid grid-cols-4 gap-2 border-y border-[var(--border)] py-3 text-center">
            <div>
              <div className="font-mono-num text-[9.5px] uppercase tracking-wider text-[var(--text-subtle)]">Sessions</div>
              <div className="mt-0.5 text-sm font-semibold tabular-nums text-[var(--text)]">{dossier.standing.sessions}</div>
            </div>
            <div>
              <div className="font-mono-num text-[9.5px] uppercase tracking-wider text-[var(--text-subtle)]">Days</div>
              <div className="mt-0.5 text-sm font-semibold tabular-nums text-[var(--text)]">{dossier.streaks.activeDays}</div>
            </div>
            <div>
              <div className="font-mono-num text-[9.5px] uppercase tracking-wider text-[var(--text-subtle)]">Day Strk</div>
              <div className="mt-0.5 text-sm font-semibold tabular-nums text-[var(--text)]">{dossier.streaks.longestDayStreak}d</div>
            </div>
            <div>
              <div className="font-mono-num text-[9.5px] uppercase tracking-wider text-[var(--text-subtle)]">Wk Strk</div>
              <div className="mt-0.5 text-sm font-semibold tabular-nums text-[var(--text)]">{dossier.streaks.longestWeekStreak}w</div>
            </div>
          </div>

          {/* Monthly spark-bar */}
          <div>
            <div className="mb-1.5 font-mono-num text-[10px] font-medium uppercase tracking-wider text-[var(--text-subtle)]">
              Monthly Effort
            </div>
            <EChart key={dossier.standing.name} option={chartOption} height={116} isDark={isDark} />
          </div>

          {/* Sport breakdown */}
          <div>
            <div className="mb-2.5 font-mono-num text-[10px] font-medium uppercase tracking-wider text-[var(--text-subtle)]">
              Sport Breakdown
            </div>
            <div className="space-y-2">
              {dossier.sports.map((sp) => {
                const pct = dossier.standing.effort > 0 ? (sp.effort / dossier.standing.effort) * 100 : 0;
                return (
                  <div key={sp.type}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="font-medium text-[var(--text)]">{sp.type}</span>
                      <span className="tabular-nums text-[var(--text-muted)]">
                        {formatEffort(sp.effort)} · {sp.sessions} {sp.sessions === 1 ? "session" : "sessions"}
                      </span>
                    </div>
                    <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.max(pct > 0 ? 2 : 0, Math.min(100, pct))}%`,
                          backgroundColor: teamColor,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Personal Bests */}
          <div>
            <div className="mb-2 font-mono-num text-[10px] font-medium uppercase tracking-wider text-[var(--text-subtle)]">
              Personal Bests
            </div>
            <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]">
              <div className="flex items-center justify-between px-3 py-2 text-xs">
                <span className="text-[var(--text-muted)]">Top Effort</span>
                <span className="font-semibold tabular-nums text-[var(--text)]">
                  {formatEffort(dossier.bestEffort.effort)} · {dossier.bestEffort.type} ({formatDateDisplay(dossier.bestEffort.dateStr)})
                </span>
              </div>
              <div className="flex items-center justify-between px-3 py-2 text-xs">
                <span className="text-[var(--text-muted)]">Longest</span>
                <span className="font-semibold tabular-nums text-[var(--text)]">
                  {dossier.longestSession.distanceKm.toFixed(1)} km · {dossier.longestSession.type} ({formatDateDisplay(dossier.longestSession.dateStr)})
                </span>
              </div>
              <div className="flex items-center justify-between px-3 py-2 text-xs">
                <span className="text-[var(--text-muted)]">Most Climb</span>
                <span className="font-semibold tabular-nums text-[var(--text)]">
                  {Math.round(dossier.mostElevation.elevationM).toLocaleString("en-US")} m ({formatDateDisplay(dossier.mostElevation.dateStr)})
                </span>
              </div>
            </div>
          </div>

          {/* Recent sessions */}
          <div>
            <div className="mb-2 font-mono-num text-[10px] font-medium uppercase tracking-wider text-[var(--text-subtle)]">
              Recent Activities
            </div>
            <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
              {dossier.recent.map((act) => (
                <div key={act.id} className="flex items-center justify-between px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--text)]">{act.type}</div>
                    <div className="font-mono-num text-[10.5px] text-[var(--text-subtle)]">
                      {formatDateDisplay(act.dateStr)}
                    </div>
                  </div>
                  <div className="text-right tabular-nums">
                    <div className="font-semibold text-[var(--text)]">{formatEffort(act.effort)}</div>
                    <div className="text-[10.5px] text-[var(--text-muted)]">
                      {act.distanceKm.toFixed(1)} km · {formatDuration(act.timeMin)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Footer actions */}
        <div className="grid grid-cols-2 gap-2.5 border-t border-[var(--border)] px-5 py-3.5">
          <button
            type="button"
            onClick={() => {
              onOpenCard(dossier.standing.name);
              onClose();
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs font-semibold text-[var(--text)] transition-colors hover:border-[var(--border-strong)]"
          >
            <CreditCard className="h-3.5 w-3.5" />
            Year in Review
          </button>
          <button
            type="button"
            disabled={!dossier.closestRivalName}
            onClick={() => {
              if (dossier.closestRivalName) {
                onCompare(dossier.standing.name, dossier.closestRivalName);
                onClose();
              }
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs font-semibold text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)] disabled:opacity-40"
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
            Head-to-Head
          </button>
        </div>
      </aside>
    </div>
  );
}
