import type { ReactNode } from "react";
import { ChevronDown, Moon, PartyPopper, RefreshCw, Sun, User } from "lucide-react";
import { type SeasonConfig, getTeamColor } from "../lib/seasons";

export type TabId = "home" | "season" | "replay" | "matchups" | "territory" | "log";

export const TABS: Array<{ id: TabId; label: string; shortLabel: string }> = [
  { id: "home", label: "Home", shortLabel: "Home" },
  { id: "season", label: "Overview", shortLabel: "Overview" },
  { id: "replay", label: "Year in Review", shortLabel: "Review" },
  { id: "matchups", label: "Head-to-Head", shortLabel: "H2H" },
  { id: "territory", label: "Map", shortLabel: "Map" },
  { id: "log", label: "Activities", shortLabel: "Log" },
];

interface AppShellProps {
  season: SeasonConfig;
  availableYears: number[];
  onSelectYear: (year: number) => void;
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
  children: ReactNode;
}

export function AppShell({
  season,
  availableYears,
  onSelectYear,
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
  children,
}: AppShellProps) {
  const sourceLabel =
    dataSource === "live" ? "Live" : dataSource === "cache" ? "Cached" : "Snapshot";
  const visibleTabs = me ? TABS : TABS.filter((t) => t.id !== "home");
  const myTeamColor = myTeam ? getTeamColor(myTeam, isDark, season) : null;
  const logoColorA = season.teams[0] ? getTeamColor(season.teams[0].id, isDark, season) : "#f97316";
  const logoColorB = season.teams[1] ? getTeamColor(season.teams[1].id, isDark, season) : "#3b82f6";

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--bg)]">
        <div className="mx-auto flex h-14 max-w-[1320px] items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6">
          <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
            <button
              type="button"
              onClick={() => onSelectTab(me ? "home" : "season")}
              className="flex shrink-0 items-center gap-2 whitespace-nowrap text-left"
            >
              <svg width="18" height="18" viewBox="0 0 20 20" className="shrink-0" aria-hidden="true">
                <path
                  d="M3.5 14.5L9 5.5"
                  stroke={logoColorA}
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
                <path
                  d="M11 14.5L16.5 5.5"
                  stroke={logoColorB}
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
              </svg>
              <span className="flex flex-col text-[11.5px] font-semibold leading-[1.1] tracking-tight text-[var(--text)] sm:flex-row sm:items-center sm:gap-1 sm:text-sm sm:leading-normal">
                <span>Sleep Comp</span>
                <span>Fitness Comp</span>
              </span>
            </button>
            {availableYears.length > 1 ? (
              <select
                aria-label="Season year"
                value={season.year}
                onChange={(e) => onSelectYear(Number(e.target.value))}
                className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono-num text-xs font-normal text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)] focus:outline-none"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            ) : (
              <span className="font-mono-num text-xs font-normal text-[var(--text-subtle)]">
                {season.year}
              </span>
            )}
          </div>

          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0.5 lg:flex"
          >
            {visibleTabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectTab(tab.id)}
                  className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors xl:px-3.5 ${
                    active
                      ? "bg-[var(--surface-subtle)] text-[var(--text)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text)]"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <span
              className="hidden items-center gap-1.5 font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)] xl:inline-flex"
              title={`Data source: ${sourceLabel}`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  dataSource === "live"
                    ? "bg-emerald-500"
                    : dataSource === "cache"
                      ? "bg-sky-500"
                      : "bg-slate-400"
                }`}
              />
              {sourceLabel}
            </span>

            <button
              type="button"
              onClick={onOpenIdentityPicker}
              title={me ? `Signed in as ${me}. Click to switch profile.` : "Browsing as Guest. Click to choose profile."}
              aria-label={me ? `Switch profile (current: ${me})` : "Choose profile (current: Guest)"}
              className="inline-flex h-8 max-w-[116px] items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--border-strong)] sm:max-w-[144px] sm:px-2.5"
            >
              {me && myTeamColor ? (
                <>
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: myTeamColor }}
                    aria-hidden="true"
                  />
                  <span className="truncate">{me}</span>
                </>
              ) : (
                <>
                  <User className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  <span className="truncate text-[var(--text-muted)]">Guest</span>
                </>
              )}
              <ChevronDown className="hidden h-3 w-3 shrink-0 text-[var(--text-subtle)] sm:block" />
            </button>
            <button
              type="button"
              onClick={onToggleConfetti}
              aria-pressed={confettiEnabled}
              title={confettiEnabled ? "Disable confetti" : "Enable confetti"}
              aria-label={confettiEnabled ? "Disable confetti" : "Enable confetti"}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-md border transition-colors ${
                confettiEnabled
                  ? "border-[var(--border-strong)] bg-[var(--surface-subtle)] text-[var(--text)]"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-subtle)] opacity-70 hover:border-[var(--border-strong)] hover:text-[var(--text)] hover:opacity-100"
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
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              title={isDark ? "Switch to light mode" : "Switch to dark mode"}
              aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)]"
            >
              {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {/* Mobile & mid-width navigation strip */}
        <div className={`grid border-t border-[var(--border)] lg:hidden ${me ? "grid-cols-6" : "grid-cols-5"}`}>
          {visibleTabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={`truncate whitespace-nowrap px-1 py-2 text-center text-[10.5px] font-medium transition-colors sm:text-xs ${
                  active
                    ? "border-b-2 border-[var(--text)] text-[var(--text)]"
                    : "border-b-2 border-transparent text-[var(--text-muted)] hover:text-[var(--text)]"
                }`}
              >
                <span className="sm:hidden">{tab.shortLabel}</span>
                <span className="hidden sm:inline">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      <main className="mx-auto max-w-[1320px] px-4 py-6 sm:px-6 sm:py-8">{children}</main>
    </div>
  );
}
