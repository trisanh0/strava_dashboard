import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { type SeasonConfig, isTeamSeason } from "../lib/seasons";

interface MapHelpModalProps {
  open: boolean;
  onClose: () => void;
  season: SeasonConfig;
}

export function MapHelpModal({ open, onClose, season }: MapHelpModalProps) {
  const hasTeams = isTeamSeason(season);
  const teamALabel = season.teams[0]?.label ?? "Team A";
  const teamBLabel = season.teams[1]?.label ?? "Team B";
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg)]/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="How the map works"
      onClick={onClose}
    >
      <div
        className="animate-modal-pop relative max-h-[85vh] max-h-[85dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-[4px] border border-[var(--border-strong)] bg-[var(--surface)] p-5 shadow-2xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-base font-semibold tracking-tight text-[var(--text)]">
            How the map works
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help"
            className="rounded-[3px] p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-5 text-sm leading-relaxed text-[var(--text-muted)]">
          {hasTeams && (
            <section className="space-y-2">
              <h3 className="text-xs font-bold text-[var(--text)]">
                Territory
              </h3>
              <p>
                Each GPS route marks small hexes on the map. Every calendar month is one round.
                The team with more hexes at the end of the month wins 1 monthly point.
              </p>
              <div className="space-y-2 rounded-[4px] border border-[var(--border)] bg-[var(--bg)] p-3 text-xs">
                <div>
                  <p className="font-semibold text-[var(--text)]">Most visits (default)</p>
                  <p className="mt-0.5">
                    The team with more visits in a hex holds it. Ties are contested and count for
                    neither team.
                  </p>
                  <p className="mt-1 text-[var(--text-subtle)]">
                    Example: {teamALabel} passes through a hex 3 times in May and {teamBLabel} passes
                    through twice. {teamALabel} holds it. If {teamBLabel} makes a third visit, the hex
                    becomes contested.
                  </p>
                </div>
                <div className="border-t border-[var(--border)] pt-2">
                  <p className="font-semibold text-[var(--text)]">Last visit</p>
                  <p className="mt-0.5">
                    The most recent visit gives the hex to that team.
                  </p>
                  <p className="mt-1 text-[var(--text-subtle)]">
                    Example: {teamALabel} visits a hex 4 times early in the month. Someone on{" "}
                    {teamBLabel} rides through it on the 28th. {teamBLabel} holds it.
                  </p>
                </div>
              </div>
              <p className="text-xs text-[var(--text-subtle)]">
                Darker shading shows more visits in that hex, from 1 up to 5 or more.
              </p>
            </section>
          )}

          <section
            className={`space-y-1.5 ${hasTeams ? "border-t border-[var(--border)] pt-4" : ""}`}
          >
            <h3 className="text-xs font-bold text-[var(--text)]">
              Heatmap
            </h3>
            <p>
              Shows every GPS route logged across all seasons on the street map. Brighter lines
              show paths used more often.
            </p>
          </section>

          <section className="space-y-1.5 border-t border-[var(--border)] pt-4">
            <h3 className="text-xs font-bold text-[var(--text)]">
              Fog of World
            </h3>
            <p>
              Covers the map in fog and clears a path along every GPS route across all seasons.
              Switch between satellite imagery and the standard map.
            </p>
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}
