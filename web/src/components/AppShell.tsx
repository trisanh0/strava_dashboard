import type { ReactNode } from "react";
import {
  Activity as ActivityIcon,
  Home,
  LayoutDashboard,
  Map as MapIcon,
  Moon,
  PartyPopper,
  RefreshCw,
  Sun,
  Swords,
  User,
} from "lucide-react";
import { REVIEW_SEASON_YEAR, type SeasonConfig, getTeamColor } from "../lib/seasons";
import { AthleteAvatar } from "./AthleteAvatar";

export type TabId = "home" | "season" | "replay" | "matchups" | "territory" | "log";

export const TABS: Array<{ id: TabId; label: string; shortLabel: string }> = [
  { id: "home", label: "Home", shortLabel: "Home" },
  { id: "season", label: "Overview", shortLabel: "Overview" },
  { id: "territory", label: "Map", shortLabel: "Map" },
  { id: "matchups", label: "Head-to-Head", shortLabel: "H2H" },
  { id: "log", label: "Activities", shortLabel: "Log" },
  { id: "replay", label: `${REVIEW_SEASON_YEAR} in Review`, shortLabel: String(REVIEW_SEASON_YEAR) },
];

const MOBILE_ICONS: Partial<Record<TabId, typeof Home>> = {
  home: Home,
  season: LayoutDashboard,
  territory: MapIcon,
  matchups: Swords,
  log: ActivityIcon,
};

interface AppShellProps {
  season: SeasonConfig;
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  me: string | null;
  myTeam: string | null;
  onOpenIdentityPicker: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  confettiEnabled: boolean;
  onToggleConfetti: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  dataSource: "live" | "cache" | "snapshot";
  goalPct?: number;
  devYears?: number[];
  onSelectDevYear?: (year: number) => void;
  children: ReactNode;
}

export function AppShell({
  season,
  activeTab,
  onSelectTab,
  me,
  myTeam,
  onOpenIdentityPicker,
  isDark,
  onToggleTheme,
  confettiEnabled,
  onToggleConfetti,
  onRefresh,
  refreshing,
  dataSource,
  goalPct = 0,
  devYears,
  onSelectDevYear,
  children,
}: AppShellProps) {
  const sourceLabel =
    dataSource === "live" ? "Live" : dataSource === "cache" ? "Cached" : "Snapshot";
  const visibleTabs = me ? TABS : TABS.filter((t) => t.id !== "home");
  const mobileBottomTabs = visibleTabs.filter((t) => t.id !== "replay");
  const myTeamColor = myTeam ? getTeamColor(myTeam, isDark, season) : "#71717a";
  const logoColorA = season.teams[0] ? getTeamColor(season.teams[0].id, isDark, season) : "#f97316";
  const logoColorB = season.teams[1]
    ? getTeamColor(season.teams[1].id, isDark, season)
    : season.teams.length === 1
      ? isDark
        ? "#a1a1aa"
        : "#71717a"
      : "#3b82f6";

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {/* Slim 48px sticky top bar */}
      <header className="sticky top-0 z-40 h-12 border-b border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-sm">
        <div className="mx-auto flex h-full max-w-[1240px] items-center justify-between gap-2 px-3 sm:gap-4 sm:px-4">
          <div className="flex min-w-0 items-center gap-4">
            <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
              <button
                type="button"
                onClick={() => onSelectTab(me ? "home" : "season")}
                className="flex shrink-0 items-center gap-2 whitespace-nowrap text-left"
              >
                <svg width="16" height="16" viewBox="0 0 20 20" className="shrink-0" aria-hidden="true">
                  <path d="M3 15L9 5" stroke={logoColorA} strokeWidth="3.4" />
                  <path d="M11 15L17 5" stroke={logoColorB} strokeWidth="3.4" />
                </svg>
                <span className="text-[13.5px] font-bold tracking-tight text-[var(--text)]">
                  Sleep Comp
                </span>
              </button>
              {devYears && devYears.length > 1 && onSelectDevYear ? (
                <div
                  className="inline-flex overflow-hidden rounded-[3px] border border-[var(--border)] bg-[var(--bg)]"
                  title="Dev season sample switcher"
                >
                  {devYears.map((yr, i) => {
                    const active = season.year === yr;
                    return (
                      <button
                        key={yr}
                        type="button"
                        onClick={() => onSelectDevYear(yr)}
                        className={`px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums transition-colors ${
                          i > 0 ? "border-l border-[var(--border)]" : ""
                        } ${
                          active
                            ? "bg-[var(--text)] text-[var(--bg)]"
                            : "text-[var(--text-subtle)] hover:text-[var(--text)]"
                        }`}
                      >
                        {yr}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span className="text-xs font-medium tabular-nums text-[var(--text-subtle)]">
                  {season.year}
                </span>
              )}
            </div>

            {/* Desktop inline tabs */}
            <nav aria-label="Primary navigation" className="hidden items-center gap-1 lg:flex">
              {visibleTabs.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => onSelectTab(tab.id)}
                    className={`shrink-0 whitespace-nowrap rounded-[3px] px-2.5 py-1.5 text-[12.5px] font-medium transition-colors ${
                      active
                        ? "bg-[var(--text)] text-[var(--bg)]"
                        : "text-[var(--text-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {/* Mobile-only Review shortcut */}
            <button
              type="button"
              onClick={() => onSelectTab("replay")}
              title={`${REVIEW_SEASON_YEAR} in Review`}
              aria-label={`${REVIEW_SEASON_YEAR} in Review`}
              className={`inline-flex h-8 items-center rounded-[3px] border px-2 text-[11px] font-semibold transition-colors lg:hidden ${
                activeTab === "replay"
                  ? "border-[var(--text)] bg-[var(--text)] text-[var(--bg)]"
                  : "border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
              }`}
            >
              Recap
            </button>

            {/* Athlete profile picker */}
            <button
              type="button"
              onClick={onOpenIdentityPicker}
              title={
                me
                  ? `Signed in as ${me}. Click to switch profile.`
                  : "Browsing as Guest. Click to choose profile."
              }
              aria-label={me ? `Switch profile (current: ${me})` : "Choose profile (current: Guest)"}
              className="inline-flex h-8 max-w-[132px] items-center gap-1.5 rounded-[3px] border border-[var(--border)] bg-[var(--bg)] px-1 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--border-strong)] sm:px-1.5"
            >
              {me ? (
                <>
                  <AthleteAvatar name={me} color={myTeamColor} size="xs" />
                  <span className="hidden truncate sm:inline">{me}</span>
                </>
              ) : (
                <>
                  <User className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  <span className="hidden truncate text-[var(--text-muted)] sm:inline">Guest</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onToggleConfetti}
              aria-pressed={confettiEnabled}
              title={confettiEnabled ? "Disable confetti" : "Enable confetti"}
              aria-label={confettiEnabled ? "Disable confetti" : "Enable confetti"}
              className={`hidden h-8 w-8 items-center justify-center rounded-[3px] border transition-colors sm:inline-flex ${
                confettiEnabled
                  ? "border-[var(--border-strong)] bg-[var(--surface-subtle)] text-[var(--text)]"
                  : "border-[var(--border)] bg-[var(--bg)] text-[var(--text-subtle)] opacity-70 hover:border-[var(--border-strong)] hover:text-[var(--text)] hover:opacity-100"
              }`}
            >
              <PartyPopper className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              title={`Refresh data (${sourceLabel})`}
              aria-label="Refresh data"
              className="inline-flex h-8 w-8 items-center justify-center rounded-[3px] border border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              title={isDark ? "Switch to light mode" : "Switch to dark mode"}
              aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
              className="inline-flex h-8 w-8 items-center justify-center rounded-[3px] border border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)]"
            >
              {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {/* Embedded 1.5px group distance goal hairline */}
        <div
          className="pointer-events-none absolute bottom-0 left-0 h-[1.5px] bg-[var(--text)] transition-[width] duration-300"
          style={{ width: `${Math.max(0, Math.min(100, goalPct))}%` }}
          aria-hidden="true"
        />
      </header>

      <main className="mx-auto max-w-[1240px] pb-20 lg:px-4 lg:pb-10">{children}</main>

      {/* Mobile thumb-friendly bottom tab bar */}
      <nav
        aria-label="Mobile navigation"
        className={`fixed inset-x-0 bottom-0 z-40 grid h-14 border-t border-[var(--border)] bg-[var(--surface)]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden ${
          mobileBottomTabs.length === 5 ? "grid-cols-5" : "grid-cols-4"
        }`}
      >
        {mobileBottomTabs.map((tab) => {
          const active = activeTab === tab.id;
          const Icon = MOBILE_ICONS[tab.id] ?? LayoutDashboard;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition-colors ${
                active ? "text-[var(--text)]" : "text-[var(--text-subtle)]"
              }`}
            >
              {active && <span className="absolute inset-x-4 top-0 h-[2px] bg-[var(--text)]" />}
              <Icon className="h-4 w-4" strokeWidth={active ? 2.4 : 1.8} />
              <span>{tab.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
