import { useEffect, useMemo, useState } from "react";
import { ArrowRightLeft, CreditCard, MapPin, X } from "lucide-react";
import type * as echarts from "echarts";
import { AthleteAvatar, getAthleteAvatarUrl } from "./AthleteAvatar";
import { EChart, chartThemeColors } from "./EChart";
import type { Activity } from "../lib/data";
import {
  computeAthleteDossier,
  formatDateDisplay,
  formatDuration,
  formatEffort,
} from "../lib/metrics";
import {
  type LightRouteActivity,
  loadLightRoutes,
  matchActivityToRoute,
} from "../lib/polyline";
import { type SeasonConfig, getTeamColor, getTeamLabel, isTeamSeason } from "../lib/seasons";

interface AthleteDrawerProps {
  athlete: string | null;
  yearActivities: Activity[];
  season: SeasonConfig;
  todayStr: string;
  isDark: boolean;
  onClose: () => void;
  onOpenCard: (athlete: string) => void;
  onCompare: (a1: string, a2: string) => void;
  onSelectActivity?: (activity: Activity, route?: LightRouteActivity | null) => void;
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
  onSelectActivity,
}: AthleteDrawerProps) {
  const tc = chartThemeColors(isDark);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [lightRoutes, setLightRoutes] = useState<LightRouteActivity[] | null>(null);

  useEffect(() => {
    setPhotoOpen(false);
  }, [athlete]);

  useEffect(() => {
    if (!athlete) return;
    let active = true;
    loadLightRoutes(season.year, false, season.routesFallback).then((routes) => {
      if (active) setLightRoutes(routes);
    });
    return () => {
      active = false;
    };
  }, [athlete, season.year, season.routesFallback]);

  useEffect(() => {
    if (!athlete) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (photoOpen) setPhotoOpen(false);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [athlete, photoOpen, onClose]);

  const dossier = useMemo(
    () => (athlete ? computeAthleteDossier(yearActivities, athlete, todayStr, season) : null),
    [athlete, yearActivities, todayStr, season],
  );

  const athleteRoutes = useMemo(
    () => (athlete && lightRoutes ? lightRoutes.filter((r) => r.name === athlete) : null),
    [athlete, lightRoutes],
  );

  const matchedRoutes = useMemo(() => {
    const map = new Map<string, LightRouteActivity | null>();
    if (!dossier || !athleteRoutes) return map;
    const items = [
      dossier.bestEffort,
      dossier.longestSession,
      dossier.mostElevation,
      ...dossier.recent,
    ];
    for (const act of items) {
      if (!map.has(act.id)) {
        map.set(act.id, matchActivityToRoute(act, athleteRoutes));
      }
    }
    return map;
  }, [dossier, athleteRoutes]);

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
  const avatarUrl = getAthleteAvatarUrl(dossier.standing.name);

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={`${dossier.standing.name} profile`}>
      <div className="fixed inset-0 bg-black/55" onClick={onClose} aria-hidden="true" />
      <aside
        className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-[var(--border)] bg-[var(--surface)] shadow-2xl"
        style={{ borderTop: `3px solid ${teamColor}` }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border)] px-5 py-4">
          <div className="flex min-w-0 items-center gap-3.5">
            {avatarUrl ? (
              <button
                type="button"
                onClick={() => setPhotoOpen(true)}
                title={`View ${dossier.standing.name}'s photo`}
                aria-label={`View ${dossier.standing.name}'s photo`}
                className="group shrink-0 cursor-zoom-in rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text)]"
              >
                <AthleteAvatar
                  name={dossier.standing.name}
                  color={teamColor}
                  size="lg"
                  className="transition-transform group-hover:scale-105"
                />
              </button>
            ) : (
              <AthleteAvatar name={dossier.standing.name} color={teamColor} size="lg" />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                <span className="font-semibold tabular-nums text-[var(--text-subtle)]">
                  #{String(dossier.standing.rank).padStart(2, "0")} / {dossier.totalAthletes}
                </span>
                <span className="text-[var(--border-strong)]">·</span>
                <span className="truncate">
                  {isTeamSeason(season)
                    ? `${getTeamLabel(dossier.standing.team, season)} · ${dossier.teamSharePct.toFixed(1)}%`
                    : `${dossier.teamSharePct.toFixed(1)}% of group`}
                </span>
              </div>
              <h2 className="mt-0.5 truncate text-2xl font-bold tracking-tight text-[var(--text)]">
                {dossier.standing.name}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close athlete profile"
            className="rounded-[3px] border border-[var(--border)] p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {/* KPIs */}
          <div className="grid grid-cols-2 divide-y divide-[var(--border)] border-y border-[var(--border)] text-center sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            <div className="px-2 py-3">
              <div className="text-[11px] text-[var(--text-subtle)]">Effort</div>
              <div className="font-display mt-0.5 whitespace-nowrap text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                {formatEffort(dossier.standing.effort)}
              </div>
            </div>
            <div className="px-2 py-3">
              <div className="text-[11px] text-[var(--text-subtle)]">Distance</div>
              <div className="font-display mt-0.5 whitespace-nowrap text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                {Math.round(dossier.standing.distanceKm).toLocaleString("en-US")} km
              </div>
            </div>
            <div className="px-2 py-3">
              <div className="text-[11px] text-[var(--text-subtle)]">Time</div>
              <div className="font-display mt-0.5 whitespace-nowrap text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                {formatDuration(dossier.standing.timeMin)}
              </div>
            </div>
            <div className="px-2 py-3">
              <div className="text-[11px] text-[var(--text-subtle)]">Elev</div>
              <div className="font-display mt-0.5 whitespace-nowrap text-2xl font-extrabold leading-none tabular-nums text-[var(--text)]">
                +{Math.round(dossier.standing.elevationM).toLocaleString("en-US")} m
              </div>
            </div>
          </div>

          {/* Consistency strip */}
          <div className="grid grid-cols-4 divide-x divide-[var(--border)] border-b border-[var(--border)] pb-3 text-center">
            <div>
              <div className="text-[11px] text-[var(--text-subtle)]">Sessions</div>
              <div className="mt-0.5 text-sm font-bold tabular-nums text-[var(--text)]">{dossier.standing.sessions}</div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--text-subtle)]">Days</div>
              <div className="mt-0.5 text-sm font-bold tabular-nums text-[var(--text)]">{dossier.streaks.activeDays}</div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--text-subtle)]">Day streak</div>
              <div className="mt-0.5 text-sm font-bold tabular-nums text-[var(--text)]">{dossier.streaks.longestDayStreak}d</div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--text-subtle)]">Week streak</div>
              <div className="mt-0.5 text-sm font-bold tabular-nums text-[var(--text)]">{dossier.streaks.longestWeekStreak}w</div>
            </div>
          </div>

          {/* Monthly spark-bar */}
          <div>
            <div className="mb-1.5 text-xs font-semibold text-[var(--text-muted)]">
              Monthly effort
            </div>
            <EChart key={dossier.standing.name} option={chartOption} height={116} isDark={isDark} />
          </div>

          {/* Sport breakdown */}
          <div>
            <div className="mb-2.5 text-xs font-semibold text-[var(--text-muted)]">
              Sport breakdown
            </div>
            <div className="space-y-2">
              {dossier.sports.map((sp) => {
                const pct = dossier.standing.effort > 0 ? (sp.effort / dossier.standing.effort) * 100 : 0;
                return (
                  <div key={sp.type}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="font-semibold text-[var(--text)]">{sp.type}</span>
                      <span className="tabular-nums text-[var(--text-muted)]">
                        {formatEffort(sp.effort)} · {sp.sessions} {sp.sessions === 1 ? "session" : "sessions"}
                      </span>
                    </div>
                    <div className="h-1 w-full bg-[var(--surface-subtle)]">
                      <div
                        className="h-full"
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
            <div className="mb-2 text-xs font-semibold text-[var(--text-muted)]">
              Personal bests
            </div>
            <div className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {[
                {
                  key: "best-effort",
                  label: "Top effort",
                  act: dossier.bestEffort,
                  value: `${formatEffort(dossier.bestEffort.effort)} · ${dossier.bestEffort.type} (${formatDateDisplay(dossier.bestEffort.dateStr)})`,
                },
                {
                  key: "longest",
                  label: "Longest",
                  act: dossier.longestSession,
                  value: `${dossier.longestSession.distanceKm.toFixed(1)} km · ${dossier.longestSession.type} (${formatDateDisplay(dossier.longestSession.dateStr)})`,
                },
                {
                  key: "most-elev",
                  label: "Most climb",
                  act: dossier.mostElevation,
                  value: `+${Math.round(dossier.mostElevation.elevationM).toLocaleString("en-US")} m (${formatDateDisplay(dossier.mostElevation.dateStr)})`,
                },
              ].map((pb) => {
                const route = athleteRoutes ? (matchedRoutes.get(pb.act.id) ?? null) : undefined;
                return (
                  <button
                    key={pb.key}
                    type="button"
                    onClick={() => onSelectActivity?.(pb.act, route)}
                    className="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center justify-between gap-2 rounded-[2px] px-1.5 py-2.5 text-left text-xs transition-colors hover:bg-[var(--surface-hover)]"
                  >
                    <span className="inline-flex shrink-0 items-center gap-1 text-[var(--text-muted)]">
                      {pb.label}
                      {route && <MapPin className="h-3 w-3 text-[var(--text-subtle)]" />}
                    </span>
                    <span className="truncate font-bold tabular-nums text-[var(--text)]">
                      {pb.value}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Recent sessions */}
          <div>
            <div className="mb-2 text-xs font-semibold text-[var(--text-muted)]">
              Recent activities
            </div>
            <div className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {dossier.recent.map((act) => {
                const route = athleteRoutes ? (matchedRoutes.get(act.id) ?? null) : undefined;
                return (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => onSelectActivity?.(act, route)}
                    className="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center justify-between gap-3 rounded-[2px] px-1.5 py-2.5 text-left text-xs transition-colors hover:bg-[var(--surface-hover)]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-semibold text-[var(--text)]">
                          {route?.title || act.type}
                        </span>
                        {route && (
                          <MapPin
                            className="h-3 w-3 shrink-0 text-[var(--text-subtle)]"
                            aria-label="Has GPS route"
                          />
                        )}
                      </div>
                      <div className="truncate text-[11px] tabular-nums text-[var(--text-subtle)]">
                        {formatDateDisplay(act.dateStr)}
                        {route?.title ? ` · ${act.type}` : ""}
                      </div>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <div className="font-bold text-[var(--text)]">{formatEffort(act.effort)}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {act.distanceKm.toFixed(1)} km · {formatDuration(act.timeMin)}
                      </div>
                    </div>
                  </button>
                );
              })}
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
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-[3px] bg-[var(--text)] px-3 text-xs font-semibold text-[var(--bg)] transition-opacity hover:opacity-90"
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
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-[3px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--text)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-40"
          >
            <ArrowRightLeft className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            Head-to-Head
          </button>
        </div>
      </aside>

      {photoOpen && avatarUrl && (
        <div
          className="animate-fade-in fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setPhotoOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={`${dossier.standing.name}'s photo`}
        >
          <div
            className="animate-modal-pop overflow-hidden rounded-[4px] border border-[var(--border-strong)] bg-[var(--surface)] shadow-2xl"
            style={{ borderTop: `3px solid ${teamColor}` }}
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={avatarUrl}
              alt={dossier.standing.name}
              className="block max-h-[75vh] w-auto max-w-[88vw] object-contain sm:max-w-[460px]"
            />
            <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[var(--text)]">
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: teamColor }}
                  aria-hidden="true"
                />
                <span className="truncate">{dossier.standing.name}</span>
              </div>
              <button
                type="button"
                onClick={() => setPhotoOpen(false)}
                aria-label="Close photo"
                className="rounded-[3px] border border-[var(--border)] p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
