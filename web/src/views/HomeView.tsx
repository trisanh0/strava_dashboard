import { useMemo, useState } from "react";
import { ArrowRight, CreditCard, MapPin, User } from "lucide-react";
import type { TabId } from "../components/AppShell";
import { AthleteAvatar } from "../components/AthleteAvatar";
import { HeroLeadSparkline } from "../components/HeroLeadSparkline";
import { NearbyHeatmapCard } from "../components/NearbyHeatmapCard";
import { RouteMiniMap } from "../components/RouteMiniMap";
import { EmptyState } from "../components/ui";
import { type Activity, getIsoWeekday } from "../lib/data";
import {
  type HomeWeeklyPoint,
  computeDailyReplayIndex,
  computeHomePersonalSummary,
  formatDateDisplay,
  formatDuration,
  formatEffort,
  formatPace,
} from "../lib/metrics";
import {
  type LightRouteActivity,
  buildRouteIndex,
  matchActivityFromIndex,
} from "../lib/polyline";
import { useLightRoutes } from "../lib/useLightRoutes";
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
  onOpenMapAt?: (target: { center: [number, number]; zoom: number }) => void;
  onSelectActivity?: (activity: Activity, route: LightRouteActivity | null) => void;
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
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">12-Week Effort</h2>
          {streakTag && (
            <span className="rounded-[2px] border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-[var(--text-muted)]">
              {streakTag}
            </span>
          )}
        </div>
        <span className="text-[11.5px] tabular-nums text-[var(--text-muted)]">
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
            stroke={isDark ? "#a1a1aa" : "#71717a"}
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
          stroke={isDark ? "rgba(255,255,255,0.14)" : "rgba(9,9,11,0.14)"}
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
                rx={1}
                fill={wk.effort > 0 ? color : isDark ? "rgba(255,255,255,0.08)" : "rgba(9,9,11,0.08)"}
                fillOpacity={
                  wk.effort === 0 ? 1 : isCurrent || isHovered ? 1 : isDark ? 0.45 : 0.4
                }
              />
              {showLabel && (
                <text
                  x={x + barW / 2}
                  y={h - 4}
                  textAnchor="middle"
                  fontSize={10}
                  fill={isCurrent || isHovered ? (isDark ? "#fafafa" : "#09090b") : "#71717a"}
                  style={{ fontFamily: "Plus Jakarta Sans, sans-serif" }}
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
  onOpenMapAt,
  onSelectActivity,
}: HomeViewProps) {
  // Load all-time lightweight routes once so Nearby stays populated early in a season
  // and filter in memory for current-year activity matching (no duplicate 500 KB fetch).
  const { routes: allLightRoutes } = useLightRoutes(season, refreshNonce, true, "all");

  const lightRoutes = useMemo(() => {
    if (!allLightRoutes) return null;
    const prefix = `${season.year}-`;
    return allLightRoutes.filter((r) => r.dateStr.startsWith(prefix));
  }, [allLightRoutes, season.year]);

  const routeIndex = useMemo(() => buildRouteIndex(lightRoutes), [lightRoutes]);

  const handleOpenNearbyMap = (target: { center: [number, number]; zoom: number }) => {
    if (onOpenMapAt) onOpenMapAt(target);
    else onNavigateTab("territory");
  };

  const summary = useMemo(
    () => computeHomePersonalSummary(yearActivities, me, todayStr, season),
    [yearActivities, me, todayStr, season],
  );
  const replayIndex = useMemo(
    () => computeDailyReplayIndex(yearActivities, season),
    [yearActivities, season],
  );

  const matchedRecent = useMemo(() => {
    if (!summary) return [];
    return summary.recentActivities.map((act) => ({
      activity: act,
      route: lightRoutes ? matchActivityFromIndex(act, routeIndex) : null,
    }));
  }, [summary, lightRoutes, routeIndex]);

  const fallbackMappedRoutes = useMemo(() => {
    if (!lightRoutes) return [];
    if (matchedRecent.some((item) => item.route !== null)) return [];
    return lightRoutes
      .filter((r) => r.name === me)
      .sort((a, b) => b.dateStr.localeCompare(a.dateStr) || b.startTs - a.startTs)
      .slice(0, 2);
  }, [lightRoutes, matchedRecent, me]);

  if (!summary) {
    return (
      <div className="border-b border-[var(--border)] bg-[var(--surface)] lg:border-x">
        <div className="px-4 py-6 sm:px-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-[var(--text)] sm:text-3xl">
              Hello, {me}
            </h1>
            <button
              type="button"
              onClick={() => onOpenCard(me)}
              className="inline-flex h-8 items-center gap-1.5 rounded-[3px] border border-[var(--border-strong)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--text)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              <CreditCard className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              {reviewYear ? `${reviewYear} in Review` : "Year in Review"}
            </button>
          </div>
          <EmptyState message={`No activities logged yet in ${season.year}.`} />
        </div>

        <NearbyHeatmapCard
          me={me}
          routes={allLightRoutes}
          isDark={isDark}
          onOpenMap={handleOpenNearbyMap}
        />
      </div>
    );
  }

  const { standing, teamScoreboard, streaks, window30d } = summary;
  const hasTeams = isTeamSeason(season);
  const myTeamColor = getTeamColor(standing.team, isDark, season);
  const totalTeamEffort = teamScoreboard.teamTotals.reduce((sum, t) => sum + t.effort, 0);
  const leadTeamId = teamScoreboard.leadTeam;
  const leadTeamColor = leadTeamId ? getTeamColor(leadTeamId, isDark, season) : myTeamColor;
  const leadTeamLabel = leadTeamId ? getTeamShortLabel(leadTeamId, season) : "";

  const streakTag =
    streaks.currentDayStreak > 0
      ? `${streaks.currentDayStreak}d streak`
      : streaks.currentWeekStreak > 0
        ? `${streaks.currentWeekStreak}w streak`
        : null;

  const numCls = "font-semibold tabular-nums text-[var(--text)]";

  return (
    <div className="border-b border-[var(--border)] bg-[var(--surface)] lg:border-x">
      {/* 1. Personal Hero */}
      <section className="relative border-b border-[var(--border)]">
        <span
          className="absolute inset-y-0 left-0 w-[3px]"
          style={{ backgroundColor: myTeamColor }}
          aria-hidden="true"
        />

        <div className="px-4 py-3.5 sm:px-6 sm:py-5">
          <div className="flex items-center justify-between gap-3 pl-1">
            <button
              type="button"
              onClick={() => onOpenAthlete(me)}
              className="flex min-w-0 items-center gap-3 text-left"
            >
              <AthleteAvatar name={me} color={myTeamColor} size="md" />
              <h1 className="truncate text-xl font-bold tracking-tight text-[var(--text)] sm:text-2xl">
                Hello, {me}.
              </h1>
            </button>

            <div className="hidden items-center gap-1.5 sm:flex">
              <button
                type="button"
                onClick={() => onOpenAthlete(me)}
                className="inline-flex h-7 items-center gap-1.5 rounded-[3px] border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs font-semibold text-[var(--text)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-subtle)]"
              >
                <User className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                Profile
              </button>
              <button
                type="button"
                onClick={() => onOpenCard(me)}
                className="inline-flex h-7 items-center gap-1.5 rounded-[3px] border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs font-semibold text-[var(--text)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-subtle)]"
              >
                <CreditCard className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                {reviewYear ? `${reviewYear} in Review` : "Year in Review"}
              </button>
            </div>
          </div>

          <p className="mt-2 max-w-3xl pl-1 text-[13px] leading-relaxed text-[var(--text-muted)] sm:mt-2.5 sm:text-sm">
            <span>
              You&apos;re <strong className={numCls}>{ordinal(standing.rank)}</strong> of{" "}
              {summary.totalAthletes}
              {hasTeams && (
                <>
                  {" "}on{" "}
                  <strong className="font-semibold text-[var(--text)]">
                    {getTeamLabel(standing.team, season)}
                  </strong>
                </>
              )}{" "}
              with <strong className={numCls}>{formatEffort(standing.effort)}</strong> effort
              {summary.leadOverSecond ? (
                <>
                  {" "}(<strong className={numCls}>{formatEffort(summary.leadOverSecond.gap)}</strong>{" "}
                  ahead of {summary.leadOverSecond.name}).
                </>
              ) : summary.ahead ? (
                <>
                  {" "}(<strong className={numCls}>{formatEffort(summary.ahead.gap)}</strong>{" "}
                  behind {summary.ahead.name} for {ordinal(summary.ahead.rank)}).
                </>
              ) : (
                "."
              )}
            </span>{" "}
            {window30d.sessions > 0 ? (
              <span>
                Over the last 30 days you&apos;ve logged{" "}
                <strong className={numCls}>{window30d.sessions}</strong>{" "}
                {window30d.sessions === 1 ? "session" : "sessions"} and{" "}
                <strong className={numCls}>{window30d.distanceKm.toFixed(1)} km</strong> (
                <strong className={numCls}>{formatEffort(window30d.effort)}</strong> effort
                {window30d.effortDeltaPct !== null && (
                  <>
                    ,{" "}
                    <strong
                      className={`font-semibold tabular-nums ${
                        window30d.effortDeltaPct >= 0 ? "text-emerald-500" : "text-rose-500"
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

          <div className="mt-2.5 flex items-center gap-4 pl-1 text-xs font-semibold text-[var(--text-muted)] sm:hidden">
            <button
              type="button"
              onClick={() => onOpenAthlete(me)}
              className="inline-flex items-center gap-1 transition-colors hover:text-[var(--text)]"
            >
              <User className="h-3.5 w-3.5" />
              Profile
              <ArrowRight className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => onOpenCard(me)}
              className="inline-flex items-center gap-1 transition-colors hover:text-[var(--text)]"
            >
              <CreditCard className="h-3.5 w-3.5" />
              {reviewYear ? `${reviewYear} in Review` : "Year in Review"}
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Slim Team Race Strip */}
        {hasTeams && (
          <div className="space-y-2 border-t border-[var(--border)] bg-[var(--bg)]/60 px-4 py-2.5 sm:px-6">
            <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                {teamScoreboard.teamTotals.map((t, idx) => (
                  <span key={t.team} className="inline-flex items-center gap-1.5">
                    {idx > 0 && <span className="text-[var(--border-strong)]">/</span>}
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: getTeamColor(t.team, isDark, season) }}
                    />
                    <span className="text-[var(--text-muted)]">
                      {getTeamShortLabel(t.team, season)}
                    </span>
                    <strong className="font-bold text-[var(--text)]">
                      {formatEffort(t.effort)}
                    </strong>
                  </span>
                ))}
                {leadTeamLabel && (
                  <span
                    className="inline-flex items-center gap-1.5 rounded-[2px] border px-2 py-0.5 text-[10.5px] font-semibold"
                    style={{
                      borderColor: `${leadTeamColor}55`,
                      backgroundColor: `${leadTeamColor}14`,
                      color: isDark ? "#fafafa" : "#09090b",
                    }}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: leadTeamColor }}
                    />
                    {leadTeamLabel} +{formatEffort(teamScoreboard.leadDiff)}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => onNavigateTab("season")}
                className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
              >
                Overview
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>

            {replayIndex.diffSeries.length >= 2 ? (
              <HeroLeadSparkline replayIndex={replayIndex} season={season} isDark={isDark} compact />
            ) : (
              <div className="flex h-1 w-full overflow-hidden bg-[var(--border)]">
                {teamScoreboard.teamTotals.map((t) => {
                  const pct =
                    totalTeamEffort > 0
                      ? (t.effort / totalTeamEffort) * 100
                      : 100 / Math.max(1, teamScoreboard.teamTotals.length);
                  return (
                    <div
                      key={t.team}
                      className="h-full"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: getTeamColor(t.team, isDark, season),
                      }}
                    />
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 2. Flush 7/5 Hairline Split: 12-Week Effort + Standings */}
      <div className="grid grid-cols-1 divide-y divide-[var(--border)] border-b border-[var(--border)] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
        <div className="px-4 py-3.5 sm:px-6 sm:py-4 lg:col-span-7">
          <WeeklyEffortBars
            weeks={summary.weeklyTrend}
            avgEffort={summary.avgWeeklyEffort}
            streakTag={streakTag}
            color={myTeamColor}
            isDark={isDark}
          />
        </div>

        <div className="flex flex-col lg:col-span-5">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-2.5 sm:px-5">
            <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">Standings</h2>
            <button
              type="button"
              onClick={() => onNavigateTab("season")}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
            >
              Full standings
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          <div className="divide-y divide-[var(--border)]">
            {summary.neighbourhood.map((row) => {
              const isMe = row.name === me;
              const rowColor = getTeamColor(row.team, isDark, season);
              return (
                <button
                  key={row.name}
                  type="button"
                  onClick={() => onOpenAthlete(row.name)}
                  className={`relative flex w-full items-center justify-between gap-3 px-4 py-2 text-left transition-colors hover:bg-[var(--surface-hover)] sm:px-5 ${
                    isMe ? "bg-[var(--surface-subtle)]/75" : ""
                  }`}
                >
                  <span
                    className="absolute inset-y-0 left-0 w-[3px]"
                    style={{ backgroundColor: rowColor }}
                    aria-hidden="true"
                  />
                  <div className="flex min-w-0 items-center gap-2.5 pl-1">
                    <span className="w-5 shrink-0 text-xs font-semibold tabular-nums text-[var(--text-subtle)]">
                      {String(row.rank).padStart(2, "0")}
                    </span>
                    <AthleteAvatar name={row.name} color={rowColor} size="sm" />
                    <span className="truncate text-[13px] font-semibold text-[var(--text)]">
                      {row.name}
                    </span>
                    {isMe && (
                      <span className="rounded-[2px] bg-[var(--text)] px-1 py-0.5 text-[9px] font-bold uppercase leading-none text-[var(--bg)]">
                        You
                      </span>
                    )}
                  </div>

                  <span className="shrink-0 text-[13px] font-bold tabular-nums text-[var(--text)]">
                    {formatEffort(row.effort)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 3. Recent Activities with RouteMiniMap previews (clickable -> ActivityDetailModal) */}
      <section className="px-4 py-3.5 sm:px-6 sm:py-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">Recent Activities</h2>
          <button
            type="button"
            onClick={() => onNavigateTab("log")}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
          >
            All activities
            <ArrowRight className="h-3 w-3" />
          </button>
        </div>

        <div
          className={`grid gap-3 ${
            matchedRecent.length === 1 ? "grid-cols-1" : "grid-cols-1 md:grid-cols-2"
          }`}
        >
          {matchedRecent.map(({ activity: act, route }) => (
            <button
              key={act.id}
              type="button"
              onClick={() =>
                onSelectActivity ? onSelectActivity(act, route) : onNavigateTab("territory")
              }
              className="group flex flex-col overflow-hidden rounded-[4px] border border-[var(--border)] bg-[var(--bg)]/45 text-left transition-colors hover:border-[var(--border-strong)]"
            >
              {route && (
                <RouteMiniMap
                  poly={route.poly}
                  color={myTeamColor}
                  isDark={isDark}
                  height={140}
                  className="!rounded-none !border-0 !border-b !border-[var(--border)]"
                />
              )}

              <div className="flex w-full flex-col gap-1.5 p-3.5">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[13.5px] font-bold text-[var(--text)] group-hover:underline">
                      {route?.title ? route.title : act.type}
                    </span>
                    {route && <MapPin className="h-3 w-3 shrink-0 text-[var(--text-subtle)]" />}
                  </div>
                  <div className="shrink-0 text-[11px] tabular-nums text-[var(--text-subtle)]">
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
                  <span className="text-[var(--border-strong)]">/</span>
                  <span>
                    <strong className="font-semibold text-[var(--text)]">
                      {act.distanceKm.toFixed(1)} km
                    </strong>
                  </span>
                  <span className="text-[var(--border-strong)]">/</span>
                  <span>{formatDuration(act.timeMin)}</span>
                  <span className="text-[var(--border-strong)]">/</span>
                  <span>
                    {act.pace > 0 ? formatPace(act.pace) : `+${Math.round(act.elevationM)} m`}
                  </span>
                </div>
              </div>
            </button>
          ))}
        </div>

        {/* Partial-backfill fallback: latest real GPS routes */}
        {fallbackMappedRoutes.length > 0 && (
          <div className="mt-4 space-y-2.5 border-t border-[var(--border)] pt-4">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[var(--text-muted)]">
                Latest Mapped Routes
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab("territory")}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
              >
                Map
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>

            <div
              className={`grid gap-3 ${
                fallbackMappedRoutes.length === 1 ? "grid-cols-1" : "grid-cols-1 md:grid-cols-2"
              }`}
            >
              {fallbackMappedRoutes.map((route) => {
                const synthActivity: Activity = {
                  id: route.id,
                  name: route.name,
                  team: route.team,
                  dateStr: route.dateStr,
                  weekday: getIsoWeekday(route.dateStr),
                  year: Number(route.dateStr.slice(0, 4)) || season.year,
                  monthNum: Number(route.dateStr.slice(5, 7)) || 1,
                  month: route.dateStr.slice(0, 7),
                  distanceKm: route.distanceKm,
                  effort: route.effort,
                  timeMin: 0,
                  pace: 0,
                  elevationM: 0,
                  type: route.type,
                };
                return (
                  <button
                    key={route.id}
                    type="button"
                    onClick={() =>
                      onSelectActivity
                        ? onSelectActivity(synthActivity, route)
                        : onNavigateTab("territory")
                    }
                    className="group flex flex-col overflow-hidden rounded-[4px] border border-[var(--border)] bg-[var(--bg)]/45 text-left transition-colors hover:border-[var(--border-strong)]"
                  >
                    <RouteMiniMap
                      poly={route.poly}
                      color={myTeamColor}
                      isDark={isDark}
                      height={132}
                      className="!rounded-none !border-0 !border-b !border-[var(--border)]"
                    />
                    <div className="flex w-full items-baseline justify-between gap-2 p-3">
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-bold text-[var(--text)] group-hover:underline">
                          {route.title || route.type}
                        </div>
                        <div className="text-[11px] tabular-nums text-[var(--text-subtle)]">
                          {formatDateDisplay(route.dateStr)} · {route.type}
                        </div>
                      </div>
                      <div className="shrink-0 text-[11.5px] tabular-nums text-[var(--text-muted)]">
                        <strong className="font-semibold text-[var(--text)]">
                          {route.distanceKm.toFixed(1)} km
                        </strong>{" "}
                        · {formatEffort(route.effort)} eff
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* 4. Compact Nearby Heatmap Preview */}
      <NearbyHeatmapCard
        me={me}
        routes={allLightRoutes}
        isDark={isDark}
        onOpenMap={handleOpenNearbyMap}
      />
    </div>
  );
}
