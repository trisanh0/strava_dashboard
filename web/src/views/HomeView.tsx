import { useEffect, useMemo, useState } from "react";
import { ArrowRight, CreditCard, User } from "lucide-react";
import type { TabId } from "../components/AppShell";
import { RouteMiniMap } from "../components/RouteMiniMap";
import { Card, EmptyState } from "../components/ui";
import type { Activity } from "../lib/data";
import {
  type HomeWeeklyPoint,
  computeHomePersonalSummary,
  formatDateDisplay,
  formatDuration,
  formatEffort,
  formatPace,
} from "../lib/metrics";
import {
  type LightRouteActivity,
  loadLightRoutes,
  matchActivityToRoute,
} from "../lib/polyline";
import {
  type SeasonConfig,
  getTeamColor,
  getTeamLabel,
  getTeamShortLabel,
  isTeamSeason,
} from "../lib/seasons";

interface HomeViewProps {
  me: string;
  yearActivities: Activity[];
  season: SeasonConfig;
  reviewYear?: number;
  todayStr: string;
  isDark: boolean;
  refreshNonce?: number;
  onOpenAthlete: (athlete: string) => void;
  onOpenCard: (athlete: string) => void;
  onNavigateTab: (tab: TabId) => void;
}

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

function WeeklyEffortBars({
  weeks,
  avgEffort,
  streakTag,
  color,
  isDark,
}: {
  weeks: HomeWeeklyPoint[];
  avgEffort: number;
  streakTag: string | null;
  color: string;
  isDark: boolean;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const maxVal = Math.max(...weeks.map((w) => w.effort), avgEffort, 1);

  const w = 520;
  const h = 84;
  const topPad = 10;
  const bottomPad = 18;
  const plotH = h - topPad - bottomPad;
  const slotW = w / Math.max(1, weeks.length);
  const barW = Math.max(12, slotW - 10);
  const avgY = topPad + plotH - (avgEffort / maxVal) * plotH;

  const activePoint = hoveredIdx !== null ? weeks[hoveredIdx] : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-[var(--text)]">12-Week Effort</h2>
          {streakTag && (
            <span className="font-mono-num rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
              {streakTag}
            </span>
          )}
        </div>
        <span className="font-mono-num text-[11px] tabular-nums text-[var(--text-muted)]">
          {activePoint
            ? `Wk ${activePoint.label}: ${formatEffort(activePoint.effort)} eff`
            : `Avg ${formatEffort(avgEffort)}/wk`}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="block w-full overflow-visible"
        role="img"
        aria-label="Weekly effort over the last 12 weeks"
      >
        {avgEffort > 0 && (
          <line
            x1={0}
            y1={avgY}
            x2={w}
            y2={avgY}
            stroke={isDark ? "#94a3b8" : "#64748b"}
            strokeOpacity={0.45}
            strokeDasharray="4 3"
            strokeWidth={1}
          />
        )}

        <line
          x1={0}
          y1={topPad + plotH}
          x2={w}
          y2={topPad + plotH}
          stroke={isDark ? "rgba(255,255,255,0.12)" : "rgba(15,23,42,0.12)"}
          strokeWidth={1}
        />

        {weeks.map((wk, idx) => {
          const barH = wk.effort > 0 ? Math.max(3, (wk.effort / maxVal) * plotH) : 2;
          const x = idx * slotW + (slotW - barW) / 2;
          const y = topPad + plotH - barH;
          const isCurrent = idx === weeks.length - 1;
          const isHovered = hoveredIdx === idx;
          const showLabel = idx === 0 || idx === 4 || idx === 8 || isCurrent;

          return (
            <g
              key={wk.weekStart}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="cursor-default"
            >
              <rect x={idx * slotW} y={0} width={slotW} height={h} fill="transparent" />
              <rect
                x={x}
                y={y}
                width={barW}
                height={barH}
                rx={3}
                fill={wk.effort > 0 ? color : isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)"}
                fillOpacity={
                  wk.effort === 0
                    ? 1
                    : isCurrent || isHovered
                      ? 1
                      : isDark
                        ? 0.45
                        : 0.4
                }
              />
              {showLabel && (
                <text
                  x={x + barW / 2}
                  y={h - 3}
                  textAnchor="middle"
                  fontSize={9.5}
                  fill={isCurrent || isHovered ? (isDark ? "#e2e8f0" : "#0f172a") : "#64748b"}
                  style={{ fontFamily: "JetBrains Mono, ui-monospace, monospace" }}
                >
                  {isCurrent ? "Now" : wk.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function HomeView({
  me,
  yearActivities,
  season,
  reviewYear,
  todayStr,
  isDark,
  refreshNonce = 0,
  onOpenAthlete,
  onOpenCard,
  onNavigateTab,
}: HomeViewProps) {
  const [lightRoutes, setLightRoutes] = useState<LightRouteActivity[] | null>(null);

  useEffect(() => {
    let active = true;
    loadLightRoutes(season.year, refreshNonce > 0, season.routesFallback).then((routes) => {
      if (active) setLightRoutes(routes);
    });
    return () => {
      active = false;
    };
  }, [season.year, season.routesFallback, refreshNonce]);

  const summary = useMemo(
    () => computeHomePersonalSummary(yearActivities, me, todayStr, season),
    [yearActivities, me, todayStr, season],
  );

  const matchedRecent = useMemo(() => {
    if (!summary) return [];
    return summary.recentActivities.map((act) => ({
      activity: act,
      route: lightRoutes ? matchActivityToRoute(act, lightRoutes) : null,
    }));
  }, [summary, lightRoutes]);

  const fallbackMappedRoutes = useMemo(() => {
    if (!lightRoutes) return [];
    if (matchedRecent.some((item) => item.route !== null)) return [];
    return lightRoutes
      .filter((r) => r.name === me)
      .sort(
        (a, b) =>
          b.dateStr.localeCompare(a.dateStr) || b.startTs - a.startTs,
      )
      .slice(0, 2);
  }, [lightRoutes, matchedRecent, me]);

  if (!summary) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-3xl font-bold tracking-tight text-[var(--text)] sm:text-4xl">
            Hello, {me}.
          </h1>
          <button
            type="button"
            onClick={() => onOpenCard(me)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--border-strong)]"
          >
            <CreditCard className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            {reviewYear ? `${reviewYear} in Review` : "Year in Review"}
          </button>
        </div>
        <EmptyState message={`No activities logged yet in ${season.year}.`} />
      </div>
    );
  }

  const { standing, teamScoreboard, streaks, window30d } = summary;
  const hasTeams = isTeamSeason(season);
  const myTeamColor = getTeamColor(standing.team, isDark, season);
  const totalTeamEffort = teamScoreboard.teamTotals.reduce((sum, t) => sum + t.effort, 0);
  const leadTeamLabel = teamScoreboard.leadTeam
    ? getTeamShortLabel(teamScoreboard.leadTeam, season)
    : "";

  const streakTag =
    streaks.currentDayStreak > 0
      ? `${streaks.currentDayStreak}d streak`
      : streaks.currentWeekStreak > 0
        ? `${streaks.currentWeekStreak}w streak`
        : null;

  const numCls = "font-semibold tabular-nums text-[var(--text)]";

  return (
    <div className="space-y-4">
      {/* 1. Compact Greeting + Narrative Blurb + Slim Team Race Strip */}
      <section className="animate-fade-up overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        <div className="p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-3xl font-bold tracking-tight text-[var(--text)] sm:text-4xl">
              Hello, {me}.
            </h1>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onOpenAthlete(me)}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--border-strong)]"
              >
                <User className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                Profile
              </button>
              <button
                type="button"
                onClick={() => onOpenCard(me)}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--border-strong)]"
              >
                <CreditCard className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                {reviewYear ? `${reviewYear} in Review` : "Year in Review"}
              </button>
            </div>
          </div>

          <p className="mt-2.5 max-w-3xl text-sm leading-relaxed text-[var(--text-muted)]">
            <span>
              You're <strong className={numCls}>{ordinal(standing.rank)}</strong> of{" "}
              {summary.totalAthletes}
              {hasTeams && (
                <>
                  {" "}on{" "}
                  <strong className="font-semibold text-[var(--text)]">
                    {getTeamLabel(standing.team, season)}
                  </strong>
                </>
              )}{" "}
              with{" "}
              <strong className={numCls}>{formatEffort(standing.effort)}</strong> effort
              {summary.leadOverSecond ? (
                <>
                  {" "}
                  (<strong className={numCls}>{formatEffort(summary.leadOverSecond.gap)}</strong> ahead
                  of {summary.leadOverSecond.name}).
                </>
              ) : summary.ahead ? (
                <>
                  {" "}
                  (<strong className={numCls}>{formatEffort(summary.ahead.gap)}</strong> behind{" "}
                  {summary.ahead.name} for {ordinal(summary.ahead.rank)}).
                </>
              ) : (
                "."
              )}
            </span>{" "}
            {window30d.sessions > 0 ? (
              <span>
                Over the last 30 days you've logged{" "}
                <strong className={numCls}>{window30d.sessions}</strong>{" "}
                {window30d.sessions === 1 ? "session" : "sessions"} and{" "}
                <strong className={numCls}>{window30d.distanceKm.toFixed(1)} km</strong> (
                <strong className={numCls}>{formatEffort(window30d.effort)}</strong> effort
                {window30d.effortDeltaPct !== null && (
                  <>
                    ,{" "}
                    <strong
                      className={`font-semibold tabular-nums ${window30d.effortDeltaPct >= 0 ? "text-emerald-500" : "text-rose-500"
                        }`}
                    >
                      {window30d.effortDeltaPct >= 0 ? "+" : ""}
                      {Math.round(window30d.effortDeltaPct)}%
                    </strong>{" "}
                    vs the prior 30 days
                  </>
                )}
                ).
              </span>
            ) : (
              <span>
                Your last session was on{" "}
                <strong className="font-semibold text-[var(--text)]">
                  {formatDateDisplay(summary.lastActiveDateStr)}
                </strong>{" "}
                (<strong className={numCls}>{standing.sessions}</strong>{" "}
                {standing.sessions === 1 ? "session" : "sessions"} this season).
              </span>
            )}
          </p>
        </div>

        {/* Slim Team Race Strip */}
        {hasTeams && (
        <div className="space-y-2 border-t border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-2.5 sm:px-5">
          <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              {teamScoreboard.teamTotals.map((t, idx) => (
                <span key={t.team} className="inline-flex items-center gap-x-2">
                  {idx > 0 && <span className="text-[var(--border-strong)]">·</span>}
                  <span>
                    <span className="text-[var(--text-muted)]">
                      {getTeamShortLabel(t.team, season)}{" "}
                    </span>
                    <strong className="font-semibold text-[var(--text)]">
                      {formatEffort(t.effort)}
                    </strong>
                  </span>
                </span>
              ))}
              {leadTeamLabel && (
                <span className="font-mono-num hidden rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)] sm:inline-block">
                  {leadTeamLabel} +{formatEffort(teamScoreboard.leadDiff)}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => onNavigateTab("season")}
              className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
            >
              Overview
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--border)]">
            {teamScoreboard.teamTotals.map((t) => {
              const pct =
                totalTeamEffort > 0
                  ? (t.effort / totalTeamEffort) * 100
                  : 100 / Math.max(1, teamScoreboard.teamTotals.length);
              return (
                <div
                  key={t.team}
                  className="h-full"
                  style={{ width: `${pct}%`, backgroundColor: getTeamColor(t.team, isDark, season) }}
                />
              );
            })}
          </div>
        </div>
        )}
      </section>

      {/* 2. Compact 2-Column Bento: 12-Week Effort + Standings */}
      <div
        className="animate-fade-up grid items-stretch gap-4 lg:grid-cols-12"
        style={{ animationDelay: "50ms" }}
      >
        <Card className="flex flex-col justify-between p-4 lg:col-span-7">
          <WeeklyEffortBars
            weeks={summary.weeklyTrend}
            avgEffort={summary.avgWeeklyEffort}
            streakTag={streakTag}
            color={myTeamColor}
            isDark={isDark}
          />
        </Card>

        <Card className="space-y-2.5 p-4 lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--text)]">Standings</h2>
            <button
              type="button"
              onClick={() => onNavigateTab("season")}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
            >
              Full standings
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
            {summary.neighbourhood.map((row) => {
              const isMe = row.name === me;
              const rowColor = getTeamColor(row.team, isDark, season);
              return (
                <button
                  key={row.name}
                  type="button"
                  onClick={() => onOpenAthlete(row.name)}
                  className={`flex w-full items-center justify-between gap-2.5 px-2.5 py-1.5 text-left transition-colors ${isMe
                      ? "bg-[var(--surface-subtle)] ring-1 ring-inset ring-[var(--border-strong)]"
                      : "hover:bg-[var(--surface-subtle)]"
                    }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="w-5 shrink-0 font-mono-num text-[11px] text-[var(--text-subtle)]">
                      {String(row.rank).padStart(2, "0")}
                    </span>
                    <span
                      className="h-3.5 w-[3px] shrink-0 rounded-full"
                      style={{ backgroundColor: rowColor }}
                      aria-hidden="true"
                    />
                    <span className="truncate text-xs font-semibold text-[var(--text)]">
                      {row.name}
                    </span>
                    {isMe && (
                      <span className="font-mono-num rounded border border-[var(--border-strong)] bg-[var(--surface)] px-1 py-0.5 text-[9px] font-medium uppercase leading-none tracking-wider text-[var(--text-muted)]">
                        You
                      </span>
                    )}
                  </div>

                  <span className="shrink-0 font-mono-num text-xs font-semibold tabular-nums text-[var(--text)]">
                    {formatEffort(row.effort)}
                  </span>
                </button>
              );
            })}
          </div>
        </Card>
      </div>

      {/* 3. Compact Recent Activities + Real Basemap Mini-Routes */}
      <div className="animate-fade-up" style={{ animationDelay: "100ms" }}>
        <Card className="space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--text)]">Recent Activities</h2>
            <button
              type="button"
              onClick={() => onNavigateTab("log")}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
            >
              All activities
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          <div
            className={`grid gap-3 ${matchedRecent.length === 1 ? "grid-cols-1" : "grid-cols-1 md:grid-cols-2"
              }`}
          >
            {matchedRecent.map(({ activity: act, route }) => (
              <div
                key={act.id}
                className="flex flex-col gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)]/50 p-3"
              >
                {route && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab("territory")}
                    className="block w-full text-left focus:outline-none"
                    aria-label={`Open ${route.title || act.type} on Map`}
                  >
                    <RouteMiniMap poly={route.poly} color={myTeamColor} isDark={isDark} height={128} />
                  </button>
                )}

                <div className="flex items-baseline justify-between gap-2">
                  <div className="truncate text-sm font-semibold text-[var(--text)]">
                    {route?.title ? route.title : act.type}
                  </div>
                  <div className="shrink-0 font-mono-num text-[11px] text-[var(--text-subtle)]">
                    {formatDateDisplay(act.dateStr)}
                    {route?.title ? ` · ${act.type}` : ""}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums text-[var(--text-muted)]">
                  <span>
                    <strong className="font-semibold text-[var(--text)]">
                      {formatEffort(act.effort)}
                    </strong>{" "}
                    eff
                  </span>
                  <span className="text-[var(--border-strong)]">·</span>
                  <span>
                    <strong className="font-semibold text-[var(--text)]">
                      {act.distanceKm.toFixed(1)} km
                    </strong>
                  </span>
                  <span className="text-[var(--border-strong)]">·</span>
                  <span>{formatDuration(act.timeMin)}</span>
                  <span className="text-[var(--border-strong)]">·</span>
                  <span>
                    {act.pace > 0 ? formatPace(act.pace) : `${Math.round(act.elevationM)} m`}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Partial-backfill fallback: latest real GPS routes with Carto basemap */}
          {fallbackMappedRoutes.length > 0 && (
            <div className="space-y-2.5 border-t border-[var(--border)] pt-3">
              <div className="flex items-center justify-between gap-2">
                <div className="font-mono-num text-[10.5px] uppercase tracking-wider text-[var(--text-subtle)]">
                  Latest Mapped Routes
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab("territory")}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
                >
                  Map
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>

              <div
                className={`grid gap-3 ${fallbackMappedRoutes.length === 1 ? "grid-cols-1" : "grid-cols-1 md:grid-cols-2"
                  }`}
              >
                {fallbackMappedRoutes.map((route) => (
                  <button
                    key={route.id}
                    type="button"
                    onClick={() => onNavigateTab("territory")}
                    className="group flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)]/50 p-3 text-left transition-all duration-150 hover:-translate-y-[1px] hover:border-[var(--border-strong)]"
                  >
                    <RouteMiniMap poly={route.poly} color={myTeamColor} isDark={isDark} height={128} />
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-[var(--text)] group-hover:underline">
                          {route.title || route.type}
                        </div>
                        <div className="font-mono-num text-[10.5px] text-[var(--text-subtle)]">
                          {formatDateDisplay(route.dateStr)} · {route.type}
                        </div>
                      </div>
                      <div className="shrink-0 font-mono-num text-[11px] tabular-nums text-[var(--text-muted)]">
                        <strong className="font-semibold text-[var(--text)]">
                          {route.distanceKm.toFixed(1)} km
                        </strong>{" "}
                        · {formatEffort(route.effort)} eff
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
