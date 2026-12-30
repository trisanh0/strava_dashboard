import type { ReactNode } from "react";
import { Moon, PartyPopper, RefreshCw, Sun } from "lucide-react";

export type TabId = "season" | "replay" | "matchups" | "territory" | "log";

export const TABS: Array<{ id: TabId; label: string; shortLabel: string }> = [
  { id: "season", label: "Overview", shortLabel: "Overview" },
  { id: "replay", label: "Year in Review", shortLabel: "Review" },
  { id: "matchups", label: "Head-to-Head", shortLabel: "H2H" },
  { id: "territory", label: "Territory", shortLabel: "Map" },
  { id: "log", label: "Activities", shortLabel: "Log" },
];

interface AppShellProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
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
  activeTab,
  onSelectTab,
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

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--bg)]">
        <div className="mx-auto flex h-14 max-w-[1320px] items-center justify-between gap-4 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => onSelectTab("season")}
            className="flex min-w-0 items-center gap-2.5 text-left"
          >
            <svg width="22" height="22" viewBox="0 0 32 32" className="shrink-0" aria-hidden="true">
              <rect width="32" height="32" rx="7" fill={isDark ? "#151a23" : "#0d1117"} />
              <path
                d="M7 22l5-7 4 4 9-11"
                fill="none"
                stroke="#f97316"
                strokeWidth="2.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="25" cy="8" r="2.6" fill="#3b82f6" />
            </svg>
            <span className="truncate text-sm font-semibold tracking-tight">Sleep Comp</span>
            <span className="font-mono-num rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
              2026
            </span>
          </button>

          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0.5 sm:flex"
          >
            {TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectTab(tab.id)}
                  className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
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

          <div className="flex items-center gap-1.5 sm:gap-2">
            <span
              className="hidden items-center gap-1.5 font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-subtle)] md:inline-flex"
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

        {/* Mobile navigation strip */}
        <div className="grid grid-cols-5 border-t border-[var(--border)] sm:hidden">
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={`py-2 text-center text-[11px] font-medium transition-colors ${
                  active
                    ? "border-b-2 border-[var(--text)] text-[var(--text)]"
                    : "border-b-2 border-transparent text-[var(--text-muted)]"
                }`}
              >
                {tab.shortLabel}
              </button>
            );
          })}
        </div>
      </header>

      <main className="mx-auto max-w-[1320px] px-4 py-6 sm:px-6 sm:py-8">{children}</main>
    </div>
  );
}
