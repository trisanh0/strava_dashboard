import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityDetailModal } from "./components/ActivityDetailModal";
import { AppShell, type TabId, TABS } from "./components/AppShell";
import { AthleteDrawer } from "./components/AthleteDrawer";
import { ConfettiCanvas } from "./components/ConfettiCanvas";
import { IdentityPicker } from "./components/IdentityPicker";
import { type Activity, getNzToday, loadActivities } from "./lib/data";
import { computeRosterByTeam, computeTeamStandings } from "./lib/metrics";
import {
  type LightRouteActivity,
  invalidateLightRoutesCache,
  loadLightRoutes,
  matchActivityToRoute,
} from "./lib/polyline";
import {
  AVAILABLE_YEARS,
  REVIEW_SEASON_YEAR,
  type SeasonConfig,
  getActiveSeasonYear,
  getSeason,
  isTeamSeason,
} from "./lib/seasons";
import { HomeView } from "./views/HomeView";
import { SeasonView } from "./views/SeasonView";

const IDENTITY_STORAGE_KEY = "sleepcomp-athlete";
const GUEST_IDENTITY = "__guest__";
const THEME_OVERRIDE_KEY = "sleepcomp-theme-override";

const ReplayView = lazy(() =>
  import("./views/ReplayView").then((m) => ({ default: m.ReplayView })),
);
const MatchupsView = lazy(() =>
  import("./views/MatchupsView").then((m) => ({ default: m.MatchupsView })),
);
const TerritoryView = lazy(() =>
  import("./views/TerritoryView").then((m) => ({ default: m.TerritoryView })),
);
const LogView = lazy(() =>
  import("./views/LogView").then((m) => ({ default: m.LogView })),
);

function ViewFallback() {
  return (
    <div className="flex min-h-[320px] items-center justify-center text-xs font-medium text-[var(--text-subtle)]">
      Loading view...
    </div>
  );
}

interface RouteState {
  tab: TabId;
  replaySub: "group" | "personal";
  replayAthlete: string;
  matchup1: string;
  matchup2: string;
}

function parseHash(): Partial<RouteState> {
  const raw = window.location.hash.replace(/^#/, "");
  if (!raw) return {};
  const parts = raw.split("/").map((p) => decodeURIComponent(p));
  const rawTab = parts[0] === "map" ? "territory" : parts[0];
  const tabId = rawTab as TabId;
  if (!TABS.some((t) => t.id === tabId)) return {};

  if (tabId === "replay" && parts[1]) {
    return { tab: tabId, replaySub: "personal", replayAthlete: parts[1] };
  }
  if (tabId === "matchups" && parts[1] && parts[2]) {
    return { tab: tabId, matchup1: parts[1], matchup2: parts[2] };
  }
  return { tab: tabId };
}

export function App() {
  const [activities, setActivities] = useState<Activity[]>([]);
  const [dataSource, setDataSource] = useState<"live" | "cache" | "snapshot">("snapshot");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drawerAthlete, setDrawerAthlete] = useState<string | null>(null);
  const [selectedActivityModal, setSelectedActivityModal] = useState<{
    activity: Activity;
    route: LightRouteActivity | null;
    season: SeasonConfig;
  } | null>(null);
  const [highlightRoute, setHighlightRoute] = useState<LightRouteActivity | null>(null);
  const [initialMapTarget, setInitialMapTarget] = useState<{
    center: [number, number];
    zoom: number;
  } | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [storedIdentity, setStoredIdentity] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(IDENTITY_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [pickerOpen, setPickerOpen] = useState(false);

  const initialHashRef = useRef<{ wasEmpty: boolean; hasExplicitTarget: boolean } | null>(null);
  if (initialHashRef.current === null) {
    const raw = window.location.hash.replace(/^#/, "");
    const first = decodeURIComponent(raw.split("/")[0] ?? "");
    const hasExplicitTarget = Boolean(first) && first !== "season" && first !== "home";
    initialHashRef.current = { wasEmpty: !raw, hasExplicitTarget };
  }
  const initialLandingResolvedRef = useRef(false);

  const [isDark, setIsDark] = useState(() => {
    try {
      const saved = window.localStorage.getItem(THEME_OVERRIDE_KEY);
      if (saved === "dark") return true;
      if (saved === "light") return false;
    } catch {
      // Ignore storage errors
    }
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  const [confettiEnabled, setConfettiEnabled] = useState(() => {
    try {
      return window.localStorage.getItem("sleepcomp-confetti") !== "off";
    } catch {
      return true;
    }
  });

  const [route, setRoute] = useState<RouteState>(() => {
    const parsed = parseHash();
    return {
      tab: parsed.tab ?? "season",
      replaySub: parsed.replaySub ?? "group",
      replayAthlete: parsed.replayAthlete ?? "",
      matchup1: parsed.matchup1 ?? "",
      matchup2: parsed.matchup2 ?? "",
    };
  });

  const todayStr = useMemo(() => getNzToday(), []);
  const calendarSeasonYear = useMemo(() => getActiveSeasonYear(todayStr), [todayStr]);
  const reviewSeason = useMemo(() => getSeason(REVIEW_SEASON_YEAR), []);

  // Optional ?year= season switcher override (defaults to current calendar season in prod;
  // local dev falls back to reviewYear when the current year is still sparse).
  const [seasonYearOverride, setSeasonYearOverride] = useState<number | null>(() => {
    const raw = Number(new URLSearchParams(window.location.search).get("year"));
    return Number.isFinite(raw) && AVAILABLE_YEARS.includes(raw) ? raw : null;
  });

  const handleSelectSeasonYear = useCallback((year: number) => {
    if (!AVAILABLE_YEARS.includes(year)) return;
    setHighlightRoute(null);
    setSelectedActivityModal(null);
    setDrawerAthlete(null);
    setSeasonYearOverride(year);
    const params = new URLSearchParams(window.location.search);
    params.set("year", String(year));
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}?${params.toString()}${window.location.hash}`,
    );
  }, []);

  const activeSeasonYear = useMemo(() => {
    if (seasonYearOverride !== null && AVAILABLE_YEARS.includes(seasonYearOverride)) {
      return seasonYearOverride;
    }
    if (import.meta.env.DEV) {
      const calCount = activities.filter((a) => a.year === calendarSeasonYear).length;
      const revCount = activities.filter((a) => a.year === reviewSeason.year).length;
      if (calCount < 5 && revCount > 0) return reviewSeason.year;
    }
    return calendarSeasonYear;
  }, [calendarSeasonYear, seasonYearOverride, activities, reviewSeason.year]);

  const season = useMemo(() => getSeason(activeSeasonYear), [activeSeasonYear]);

  useEffect(() => {
    document.title = `Sleep Comp Fitness Comp ${season.year}`;
  }, [season.year]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
  }, [isDark]);

  // Track device light/dark preference when the user hasn't set a manual override
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => {
      try {
        const saved = window.localStorage.getItem(THEME_OVERRIDE_KEY);
        if (saved === "dark" || saved === "light") return;
      } catch {
        // Ignore storage errors
      }
      setIsDark(e.matches);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const handleToggleTheme = () => {
    setIsDark((prev) => {
      const next = !prev;
      try {
        const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
        if (next === prefersDark) {
          window.localStorage.removeItem(THEME_OVERRIDE_KEY);
        } else {
          window.localStorage.setItem(THEME_OVERRIDE_KEY, next ? "dark" : "light");
        }
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const handleToggleConfetti = () => {
    setConfettiEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("sleepcomp-confetti", next ? "on" : "off");
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseHash();
      setRoute({
        tab: parsed.tab ?? "season",
        replaySub: parsed.replaySub ?? "group",
        replayAthlete: parsed.replayAthlete ?? "",
        matchup1: parsed.matchup1 ?? "",
        matchup2: parsed.matchup2 ?? "",
      });
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    let hash = `#${route.tab}`;
    if (route.tab === "replay" && route.replaySub === "personal" && route.replayAthlete) {
      hash += `/${encodeURIComponent(route.replayAthlete)}`;
    } else if (route.tab === "matchups" && route.matchup1 && route.matchup2) {
      hash += `/${encodeURIComponent(route.matchup1)}/${encodeURIComponent(route.matchup2)}`;
    }
    if (window.location.hash !== hash) {
      window.history.pushState(
        null,
        "",
        `${window.location.pathname}${window.location.search}${hash}`,
      );
    }
  }, [route]);

  const fetchData = useCallback(async (forceRefresh = false) => {
    try {
      if (forceRefresh) {
        setRefreshing(true);
        invalidateLightRoutesCache();
        setRefreshNonce((n) => n + 1);
      } else {
        setLoading(true);
      }
      setError(null);
      const result = await loadActivities(forceRefresh);
      setActivities(result.activities);
      setDataSource(result.source);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load activity data.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchData(false);
  }, [fetchData]);

  const yearActivities = useMemo(
    () => activities.filter((a) => a.year === season.year),
    [activities, season.year],
  );
  const reviewYearActivities = useMemo(
    () => activities.filter((a) => a.year === reviewSeason.year),
    [activities, reviewSeason.year],
  );

  const reviewWinningTeam = useMemo(() => {
    if (!isTeamSeason(reviewSeason) || reviewYearActivities.length === 0) return null;
    const teamStandings = computeTeamStandings(reviewYearActivities);
    if (teamStandings.length === 0) return null;
    if (
      teamStandings.length >= 2 &&
      Math.abs(teamStandings[0].effort - teamStandings[1].effort) < 0.001
    ) {
      return null;
    }
    return teamStandings[0].team;
  }, [reviewSeason, reviewYearActivities]);

  const rosterByTeam = useMemo(
    () => computeRosterByTeam(yearActivities, season),
    [yearActivities, season],
  );

  const validMemberMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const group of rosterByTeam) {
      for (const member of group.members) {
        m.set(member.name, group.team);
      }
    }
    return m;
  }, [rosterByTeam]);

  const me =
    storedIdentity && storedIdentity !== GUEST_IDENTITY && validMemberMap.has(storedIdentity)
      ? storedIdentity
      : null;
  const myTeam = me ? validMemberMap.get(me) ?? null : null;

  // Resolve initial landing tab once activities load
  useEffect(() => {
    if (loading || error || initialLandingResolvedRef.current) return;
    initialLandingResolvedRef.current = true;
    if (initialHashRef.current?.wasEmpty && me) {
      setRoute((r) => ({ ...r, tab: "home" }));
    }
  }, [loading, error, me]);

  // Guard against landing on #home when no valid athlete is selected
  useEffect(() => {
    if (loading || error) return;
    if (route.tab === "home" && !me) {
      setRoute((r) => ({ ...r, tab: "season" }));
    }
  }, [loading, error, route.tab, me]);

  const drawerYearActivities = route.tab === "replay" ? reviewYearActivities : yearActivities;
  const drawerSeason = route.tab === "replay" ? reviewSeason : season;

  const showSplash =
    !loading &&
    !error &&
    rosterByTeam.length > 0 &&
    storedIdentity === null &&
    !initialHashRef.current?.hasExplicitTarget;

  const handleSelectAthlete = useCallback(
    (name: string) => {
      try {
        window.localStorage.setItem(IDENTITY_STORAGE_KEY, name);
      } catch {
        // Ignore storage errors
      }
      const fromSplash = showSplash;
      setStoredIdentity(name);
      setPickerOpen(false);
      setRoute((r) => ({
        ...r,
        tab: fromSplash || r.tab === "season" ? "home" : r.tab,
        replayAthlete: "",
        matchup1: "",
        matchup2: "",
      }));
      if (fromSplash) {
        window.scrollTo({ top: 0 });
      }
    },
    [showSplash],
  );

  const handleSelectGuest = useCallback(() => {
    try {
      window.localStorage.setItem(IDENTITY_STORAGE_KEY, GUEST_IDENTITY);
    } catch {
      // Ignore storage errors
    }
    setStoredIdentity(GUEST_IDENTITY);
    setPickerOpen(false);
    setRoute((r) => ({
      ...r,
      tab: r.tab === "home" ? "season" : r.tab,
    }));
  }, []);

  const handleNavigateTab = useCallback((tab: TabId) => {
    setRoute((r) => ({ ...r, tab }));
    window.scrollTo({ top: 0 });
  }, []);

  const handleOpenMatchup = (a1: string, a2: string) => {
    setRoute((r) => ({ ...r, tab: "matchups", matchup1: a1, matchup2: a2 }));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleOpenCard = (athlete: string) => {
    setRoute((r) => ({ ...r, tab: "replay", replaySub: "personal", replayAthlete: athlete }));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSelectActivity = useCallback(
    (
      activity: Activity,
      activityRoute?: LightRouteActivity | null,
      activitySeason?: SeasonConfig,
    ) => {
      const targetSeason = activitySeason ?? season;
      setSelectedActivityModal({
        activity,
        route: activityRoute ?? null,
        season: targetSeason,
      });
      if (activityRoute === undefined) {
        loadLightRoutes(targetSeason.year, false, targetSeason.routesFallback).then((routes) => {
          if (!routes) return;
          const matched = matchActivityToRoute(activity, routes);
          if (!matched) return;
          setSelectedActivityModal((cur) =>
            cur && cur.activity.id === activity.id ? { ...cur, route: matched } : cur,
          );
        });
      }
    },
    [season],
  );

  const handleViewRouteOnMap = useCallback((activityRoute: LightRouteActivity | null) => {
    setDrawerAthlete(null);
    setInitialMapTarget(null);
    if (activityRoute) {
      setHighlightRoute(activityRoute);
    }
    setRoute((r) => ({ ...r, tab: "territory" }));
    window.scrollTo({ top: 0 });
  }, []);

  const handleOpenMapAt = useCallback((target: { center: [number, number]; zoom: number }) => {
    setHighlightRoute(null);
    setInitialMapTarget(target);
    setRoute((r) => ({ ...r, tab: "territory" }));
    window.scrollTo({ top: 0 });
  }, []);

  const handleConsumeInitialMapTarget = useCallback(() => {
    setInitialMapTarget(null);
  }, []);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] text-xs font-medium text-[var(--text-subtle)]">
        Loading {season.year} season data...
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[var(--bg)] px-4 text-center">
        <div className="text-sm font-medium text-[var(--text)]">{error}</div>
        <button
          type="button"
          onClick={() => void fetchData(true)}
          className="rounded-[3px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text)]"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <>
      <ConfettiCanvas
        enabled={confettiEnabled}
        isDark={isDark}
        season={reviewSeason}
        winningTeam={reviewWinningTeam}
      />

      <AppShell
        season={season}
        activeTab={route.tab}
        onSelectTab={handleNavigateTab}
        me={me}
        myTeam={myTeam}
        onOpenIdentityPicker={() => setPickerOpen(true)}
        isDark={isDark}
        onToggleTheme={handleToggleTheme}
        confettiEnabled={confettiEnabled}
        onToggleConfetti={handleToggleConfetti}
        onRefresh={() => void fetchData(true)}
        refreshing={refreshing}
        dataSource={dataSource}
        seasonYears={AVAILABLE_YEARS}
        onSelectSeasonYear={handleSelectSeasonYear}
      >
        <div key={`${season.year}-${route.tab}`} className="animate-fade-up">
          {route.tab === "home" && me && (
            <HomeView
              me={me}
              yearActivities={yearActivities}
              season={season}
              reviewYear={reviewSeason.year}
              todayStr={todayStr}
              isDark={isDark}
              refreshNonce={refreshNonce}
              onOpenAthlete={setDrawerAthlete}
              onOpenCard={handleOpenCard}
              onNavigateTab={handleNavigateTab}
              onOpenMapAt={handleOpenMapAt}
              onSelectActivity={handleSelectActivity}
            />
          )}

          {route.tab === "season" && (
            <SeasonView
              yearActivities={yearActivities}
              season={season}
              todayStr={todayStr}
              isDark={isDark}
              me={me}
              onOpenAthlete={setDrawerAthlete}
              onOpenMatchup={handleOpenMatchup}
              onSelectActivity={handleSelectActivity}
            />
          )}

          <Suspense fallback={<ViewFallback />}>
            {route.tab === "replay" && (
              <ReplayView
                yearActivities={reviewYearActivities}
                season={reviewSeason}
                isDark={isDark}
                me={me}
                subview={route.replaySub}
                selectedAthlete={route.replayAthlete}
                onSubviewChange={(replaySub) => setRoute((r) => ({ ...r, replaySub }))}
                onSelectAthlete={(replayAthlete) => setRoute((r) => ({ ...r, replayAthlete }))}
                onOpenAthlete={setDrawerAthlete}
                onSelectActivity={(act) => handleSelectActivity(act, undefined, reviewSeason)}
              />
            )}

            {route.tab === "matchups" && (
              <MatchupsView
                yearActivities={yearActivities}
                season={season}
                athlete1={route.matchup1}
                athlete2={route.matchup2}
                me={me}
                onChangeAthletes={(matchup1, matchup2) =>
                  setRoute((r) => ({ ...r, matchup1, matchup2 }))
                }
                onOpenAthlete={setDrawerAthlete}
                isDark={isDark}
              />
            )}

            {route.tab === "territory" && (
              <TerritoryView
                season={season}
                allActivities={activities}
                isDark={isDark}
                me={me}
                myTeam={myTeam}
                refreshNonce={refreshNonce}
                onOpenAthlete={setDrawerAthlete}
                highlightRoute={highlightRoute}
                onSelectHighlightRoute={setHighlightRoute}
                onClearHighlightRoute={() => setHighlightRoute(null)}
                initialMapTarget={initialMapTarget}
                onConsumeInitialMapTarget={handleConsumeInitialMapTarget}
              />
            )}

            {route.tab === "log" && (
              <LogView
                yearActivities={yearActivities}
                season={season}
                isDark={isDark}
                me={me}
                refreshNonce={refreshNonce}
                onOpenAthlete={setDrawerAthlete}
                onSelectActivity={handleSelectActivity}
              />
            )}
          </Suspense>
        </div>
      </AppShell>

      {(showSplash || pickerOpen) && (
        <IdentityPicker
          mode={showSplash ? "splash" : "switcher"}
          season={season}
          rosterByTeam={rosterByTeam}
          currentIdentity={storedIdentity}
          isDark={isDark}
          onSelectAthlete={handleSelectAthlete}
          onSelectGuest={handleSelectGuest}
          onClose={() => setPickerOpen(false)}
        />
      )}

      <ActivityDetailModal
        activity={selectedActivityModal?.activity ?? null}
        route={selectedActivityModal?.route ?? null}
        season={selectedActivityModal?.season ?? season}
        isDark={isDark}
        onClose={() => setSelectedActivityModal(null)}
        onViewOnMap={handleViewRouteOnMap}
        onOpenAthlete={setDrawerAthlete}
      />

      <AthleteDrawer
        athlete={drawerAthlete}
        yearActivities={drawerYearActivities}
        season={drawerSeason}
        todayStr={todayStr}
        isDark={isDark}
        refreshNonce={refreshNonce}
        onClose={() => setDrawerAthlete(null)}
        onOpenCard={handleOpenCard}
        onCompare={handleOpenMatchup}
        onSelectActivity={(act, rt) => handleSelectActivity(act, rt, drawerSeason)}
      />
    </>
  );
}

export default App;
