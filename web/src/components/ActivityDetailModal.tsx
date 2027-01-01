import { useEffect } from "react";
import { Map as MapIcon, User, X } from "lucide-react";
import type { Activity } from "../lib/data";
import {
  formatDateDisplay,
  formatDuration,
  formatEffort,
  formatPace,
} from "../lib/metrics";
import type { LightRouteActivity } from "../lib/polyline";
import { type SeasonConfig, getTeamColor, getTeamLabel, isTeamSeason } from "../lib/seasons";
import { AthleteAvatar } from "./AthleteAvatar";
import { RouteMiniMap } from "./RouteMiniMap";

interface ActivityDetailModalProps {
  activity: Activity | null;
  route: LightRouteActivity | null;
  season: SeasonConfig;
  isDark: boolean;
  onClose: () => void;
  onViewOnMap: (route: LightRouteActivity | null) => void;
  onOpenAthlete: (name: string) => void;
}

export function ActivityDetailModal({
  activity,
  route,
  season,
  isDark,
  onClose,
  onViewOnMap,
  onOpenAthlete,
}: ActivityDetailModalProps) {
  useEffect(() => {
    if (!activity) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [activity, onClose]);

  if (!activity) return null;

  const color = getTeamColor(activity.team, isDark, season);
  const hasTeams = isTeamSeason(season);

  return (
    <div
      className="animate-fade-in fixed inset-0 z-[80] flex items-end justify-center bg-black/55 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${activity.name} ${activity.type} details`}
    >
      <div
        className="animate-modal-pop relative w-full max-w-lg overflow-hidden rounded-t-[6px] border border-[var(--border-strong)] bg-[var(--surface)] text-[var(--text)] shadow-2xl sm:rounded-[4px]"
        style={{ borderTop: `3px solid ${color}` }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <AthleteAvatar name={activity.name} color={color} size="md" />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">{activity.name}</div>
              <div className="truncate text-xs text-[var(--text-subtle)]">
                {formatDateDisplay(activity.dateStr)} · {activity.type}
                {hasTeams ? ` · ${getTeamLabel(activity.team, season)}` : ""}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close activity details"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[3px] border border-[var(--border)] text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="max-h-[78vh] overflow-y-auto p-4 sm:p-5">
          <h3 className="text-lg font-bold tracking-tight">
            {route?.title ? route.title : `${activity.type} session`}
          </h3>

          <div className="mt-3.5">
            {route ? (
              <RouteMiniMap
                poly={route.poly}
                color={color}
                isDark={isDark}
                height={210}
                className="!rounded-[2px]"
              />
            ) : (
              <div className="flex h-28 flex-col items-center justify-center gap-1.5 rounded-[2px] border border-dashed border-[var(--border-strong)] bg-[var(--surface-subtle)] px-4 text-center text-xs text-[var(--text-subtle)]">
                <MapIcon className="h-4 w-4 opacity-70" />
                <span>No GPS route saved for this activity</span>
              </div>
            )}
          </div>

          {/* Centered 4-stat hairline strip */}
          <div className="mt-4 grid grid-cols-2 divide-y divide-[var(--border)] border-y border-[var(--border)] text-center sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            <div className="px-2 py-3">
              <div className="text-[11px] text-[var(--text-subtle)]">Effort</div>
              <div className="font-display mt-0.5 text-2xl font-extrabold leading-none tabular-nums">
                {formatEffort(activity.effort)}
              </div>
            </div>
            <div className="px-2 py-3">
              <div className="text-[11px] text-[var(--text-subtle)]">Distance</div>
              <div className="font-display mt-0.5 text-2xl font-extrabold leading-none tabular-nums">
                {activity.distanceKm.toFixed(1)} km
              </div>
            </div>
            <div className="px-2 py-3">
              <div className="text-[11px] text-[var(--text-subtle)]">Time</div>
              <div className="font-display mt-0.5 text-2xl font-extrabold leading-none tabular-nums">
                {formatDuration(activity.timeMin)}
              </div>
            </div>
            <div className="px-2 py-3">
              <div className="text-[11px] text-[var(--text-subtle)]">
                {activity.pace > 0 ? "Pace" : "Elevation"}
              </div>
              <div className="font-display mt-0.5 text-2xl font-extrabold leading-none tabular-nums">
                {activity.pace > 0
                  ? formatPace(activity.pace)
                  : `+${Math.round(activity.elevationM)} m`}
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                onViewOnMap(route);
              }}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-[3px] bg-[var(--text)] px-3 text-xs font-semibold text-[var(--bg)] transition-opacity hover:opacity-90"
            >
              <MapIcon className="h-3.5 w-3.5" />
              <span>{route ? "Highlight on Map" : "Open Map"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAthlete(activity.name);
              }}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-[3px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--text)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              <User className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <span>Athlete Profile</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
