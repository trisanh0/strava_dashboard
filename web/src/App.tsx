import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { AppShell, type TabId, TABS } from "./components/AppShell";
import { AthleteDrawer } from "./components/AthleteDrawer";
import { ConfettiCanvas } from "./components/ConfettiCanvas";
import { COMPETITION_YEAR } from "./lib/constants";
import { type Activity, getNzToday, loadActivities } from "./lib/data";
import { SeasonView } from "./views/SeasonView";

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
    <div className="flex min-h-[320px] items-center justify-center font-mono-num text-xs uppercase tracking-wider text-[var(--text-subtle)]">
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
  const tabId = parts[0] as TabId;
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

  const [isDark, setIsDark] = useState(() => {
    const saved = window.localStorage.getItem("sleepcomp-theme");
    if (saved === "dark") return true;
    if (saved === "light") return false;
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  const [confettiEnabled, setConfettiEnabled] = useState(() => {
    return window.localStorage.getItem("sleepcomp-confetti") !== "off";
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

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
  }, [isDark]);

  // Track device light/dark preference when the user hasn't set a manual override
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => {
      const saved = window.localStorage.getItem("sleepcomp-theme");
      if (saved !== "dark" && saved !== "light") {
        setIsDark(e.matches);
      }
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const handleToggleTheme = () => {
    setIsDark((prev) => {
      const next = !prev;
      window.localStorage.setItem("sleepcomp-theme", next ? "dark" : "light");
      return next;
    });
  };

  const handleToggleConfetti = () => {
    setConfettiEnabled((prev) => {
      const next = !prev;
      window.localStorage.setItem("sleepcomp-confetti", next ? "on" : "off");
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
      window.history.pushState(null, "", hash);
    }
  }, [route]);

  const fetchData = useCallback(async (forceRefresh = false) => {
    try {
      if (forceRefresh) setRefreshing(true);
      else setLoading(true);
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
    () => activities.filter((a) => a.year === COMPETITION_YEAR),
    [activities],
  );

  const handleOpenMatchup = (a1: string, a2: string) => {
    setRoute((r) => ({ ...r, tab: "matchups", matchup1: a1, matchup2: a2 }));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleOpenCard = (athlete: string) => {
    setRoute((r) => ({ ...r, tab: "replay", replaySub: "personal", replayAthlete: athlete }));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] font-mono-num text-xs uppercase tracking-wider text-[var(--text-subtle)]">
        Loading 2026 season data...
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
          className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text)]"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <>
      <ConfettiCanvas enabled={confettiEnabled} isDark={isDark} />

      <AppShell
        activeTab={route.tab}
        onSelectTab={(tab) => {
          setRoute((r) => ({ ...r, tab }));
          window.scrollTo({ top: 0 });
        }}
        isDark={isDark}
        onToggleTheme={handleToggleTheme}
        confettiEnabled={confettiEnabled}
        onToggleConfetti={handleToggleConfetti}
        onRefresh={() => void fetchData(true)}
        refreshing={refreshing}
        dataSource={dataSource}
      >
        {route.tab === "season" && (
          <SeasonView
            yearActivities={yearActivities}
            year={COMPETITION_YEAR}
            todayStr={todayStr}
            isDark={isDark}
            onOpenAthlete={setDrawerAthlete}
            onOpenMatchup={handleOpenMatchup}
          />
        )}

        <Suspense fallback={<ViewFallback />}>
          {route.tab === "replay" && (
            <ReplayView
              yearActivities={yearActivities}
              year={COMPETITION_YEAR}
              isDark={isDark}
              subview={route.replaySub}
              selectedAthlete={route.replayAthlete}
              onSubviewChange={(replaySub) => setRoute((r) => ({ ...r, replaySub }))}
              onSelectAthlete={(replayAthlete) => setRoute((r) => ({ ...r, replayAthlete }))}
              onOpenAthlete={setDrawerAthlete}
            />
          )}

          {route.tab === "matchups" && (
            <MatchupsView
              yearActivities={yearActivities}
              athlete1={route.matchup1}
              athlete2={route.matchup2}
              onChangeAthletes={(matchup1, matchup2) => setRoute((r) => ({ ...r, matchup1, matchup2 }))}
              onOpenAthlete={setDrawerAthlete}
              isDark={isDark}
            />
          )}

          {route.tab === "territory" && (
            <TerritoryView isDark={isDark} onOpenAthlete={setDrawerAthlete} />
          )}

          {route.tab === "log" && (
            <LogView
              yearActivities={yearActivities}
              isDark={isDark}
              onOpenAthlete={setDrawerAthlete}
            />
          )}
        </Suspense>
      </AppShell>

      <AthleteDrawer
        athlete={drawerAthlete}
        yearActivities={yearActivities}
        todayStr={todayStr}
        isDark={isDark}
        onClose={() => setDrawerAthlete(null)}
        onOpenCard={handleOpenCard}
        onCompare={handleOpenMatchup}
      />
    </>
  );
}

export default App;
