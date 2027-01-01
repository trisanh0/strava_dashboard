import { useEffect } from "react";
import { Check, User, X } from "lucide-react";
import type { RosterMember } from "../lib/metrics";
import { type SeasonConfig, getTeamColor, getTeamLabel } from "../lib/seasons";
import { AthleteAvatar } from "./AthleteAvatar";

interface IdentityPickerProps {
  mode: "splash" | "switcher";
  season: SeasonConfig;
  rosterByTeam: Array<{ team: string; members: RosterMember[] }>;
  currentIdentity: string | null;
  isDark: boolean;
  onSelectAthlete: (name: string) => void;
  onSelectGuest: () => void;
  onClose?: () => void;
}

export function IdentityPicker({
  mode,
  season,
  rosterByTeam,
  currentIdentity,
  isDark,
  onSelectAthlete,
  onSelectGuest,
  onClose,
}: IdentityPickerProps) {
  const logoColorA = season.teams[0] ? getTeamColor(season.teams[0].id, isDark, season) : "#f97316";
  const logoColorB = season.teams[1]
    ? getTeamColor(season.teams[1].id, isDark, season)
    : season.teams.length === 1
      ? isDark
        ? "#a1a1aa"
        : "#71717a"
      : "#3b82f6";
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (mode === "switcher" && onClose) onClose();
        else if (mode === "splash") onSelectGuest();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mode, onClose, onSelectGuest]);

  const isGuestActive = currentIdentity === "__guest__";

  return (
    <div
      className={`animate-fade-in fixed inset-0 z-50 overflow-y-auto ${
        mode === "splash" ? "bg-[var(--bg)]" : "bg-[var(--bg)]/92 backdrop-blur-sm"
      }`}
      role="dialog"
      aria-modal="true"
      aria-label={mode === "splash" ? "Choose your profile" : "Switch profile"}
      onClick={mode === "switcher" ? onClose : undefined}
    >
      <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center px-4 py-6 sm:px-6">
        <div
          className="animate-modal-pop relative rounded-[4px] border border-[var(--border-strong)] bg-[var(--surface)] p-5 shadow-2xl sm:p-7"
          onClick={(e) => e.stopPropagation()}
        >
          {mode === "switcher" && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close profile switcher"
              className="absolute right-4 top-4 rounded-[3px] p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}

          {/* Header */}
          <div className="flex flex-col items-center text-center">
            <div className="flex items-center gap-2 whitespace-nowrap">
              <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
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
              <span className="text-sm font-semibold tracking-tight text-[var(--text)]">
                Sleep Comp Fitness Comp
              </span>
              <span className="tabular-nums text-xs font-normal text-[var(--text-subtle)]">
                {season.year}
              </span>
            </div>

            <h1 className="mt-3 text-xl font-bold tracking-tight text-[var(--text)] sm:text-2xl">
              {mode === "splash" ? "Who's checking in?" : "Switch profile"}
            </h1>
          </div>

          {/* Guest Option above teams */}
          <div className="mt-5">
            <button
              type="button"
              onClick={onSelectGuest}
              className={`flex w-full items-center justify-between gap-3 rounded-[3px] border px-3.5 py-2.5 text-left transition-colors ${
                isGuestActive
                  ? "border-[var(--border-strong)] bg-[var(--surface-hover)]"
                  : "border-[var(--border)] bg-[var(--surface-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)]"
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]">
                  <User className="h-4 w-4" />
                </div>
                <span className="text-sm font-semibold text-[var(--text)]">
                  {mode === "splash" ? "Continue as Guest" : "Browse as Guest"}
                </span>
              </div>
              {isGuestActive && <Check className="h-4 w-4 shrink-0 text-[var(--text)]" />}
            </button>
          </div>

          {/* Dynamic Roster Grouped by Team */}
          <div className="mt-5 space-y-5">
            {rosterByTeam.map(({ team, members }) => {
              const teamColor = getTeamColor(team, isDark, season);
              return (
                <section key={team} className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: teamColor }}
                      aria-hidden="true"
                    />
                    <h2 className="text-xs font-semibold text-[var(--text-muted)]">
                      {getTeamLabel(team, season)}
                    </h2>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {members.map((member) => {
                      const active = currentIdentity === member.name;
                      return (
                        <button
                          key={member.name}
                          type="button"
                          onClick={() => onSelectAthlete(member.name)}
                          className={`flex items-center gap-2.5 rounded-[3px] border p-2.5 text-left transition-colors ${
                            active
                              ? "border-[var(--text)] bg-[var(--surface-subtle)]"
                              : "border-[var(--border)] bg-[var(--bg)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-subtle)]"
                          }`}
                        >
                          <AthleteAvatar name={member.name} color={teamColor} size="md" />
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--text)]">
                            {member.name}
                          </span>
                          {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--text)]" />}
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
