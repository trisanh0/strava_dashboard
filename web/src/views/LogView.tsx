import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, MapPin, Search } from "lucide-react";
import { AthleteAvatar } from "../components/AthleteAvatar";
import { EmptyState, SegmentedControl, Select } from "../components/ui";
import { MONTH_SHORT } from "../lib/constants";
import type { Activity } from "../lib/data";
import { formatDateDisplay, formatDuration, formatEffort, formatPace } from "../lib/metrics";
import {
  type LightRouteActivity,
  matchActivityFromIndex,
} from "../lib/polyline";
import { useLightRoutes } from "../lib/useLightRoutes";
import { type SeasonConfig, getSeason, getTeamColor, isTeamSeason } from "../lib/seasons";

interface LogViewProps {
  activities: Activity[];
  season: SeasonConfig;
  isDark: boolean;
  me?: string | null;
  refreshNonce?: number;
  onOpenAthlete: (athlete: string, year?: number) => void;
  onSelectActivity?: (
    activity: Activity,
    route: LightRouteActivity | null,
    activitySeason?: SeasonConfig,
  ) => void;
}

type SortKey = "dateStr" | "distanceKm" | "timeMin" | "pace" | "elevationM" | "effort";
const PAGE_SIZE = 25;

export function LogView({
  activities,
  season,
  isDark,
  me = null,
  refreshNonce = 0,
  onOpenAthlete,
  onSelectActivity,
}: LogViewProps) {
  const [query, setQuery] = useState("");
  const [yearFilter, setYearFilter] = useState<string>("All");
  const [scopeFilter, setScopeFilter] = useState<string>("All");
  const [sportFilter, setSportFilter] = useState("All");
  const [monthFilter, setMonthFilter] = useState("All");
  const [sortKey, setSortKey] = useState<SortKey>("dateStr");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(0);
  const { routes: lightRoutes, routeIndex } = useLightRoutes(season, refreshNonce, true, true);

  const yearOptions = useMemo(
    () => Array.from(new Set(activities.map((a) => a.year))).sort((a, b) => b - a),
    [activities],
  );

  const yearScoped = useMemo(
    () =>
      yearFilter === "All"
        ? activities
        : activities.filter((a) => String(a.year) === yearFilter),
    [activities, yearFilter],
  );

  const activeFilterSeason = useMemo(
    () => (yearFilter === "All" ? null : getSeason(Number(yearFilter))),
    [yearFilter],
  );
  const showTeamScope = Boolean(activeFilterSeason && isTeamSeason(activeFilterSeason));

  useEffect(() => {
    if (yearFilter !== "All" && !yearOptions.some((y) => String(y) === yearFilter)) {
      setYearFilter("All");
      setPage(0);
    }
  }, [yearFilter, yearOptions]);

  useEffect(() => {
    if (!me && scopeFilter === "Me") {
      setScopeFilter("All");
      setPage(0);
    } else if (!showTeamScope && scopeFilter !== "All" && scopeFilter !== "Me") {
      setScopeFilter("All");
      setPage(0);
    } else if (
      showTeamScope &&
      activeFilterSeason &&
      scopeFilter !== "All" &&
      scopeFilter !== "Me" &&
      !activeFilterSeason.teams.some((t) => t.id === scopeFilter)
    ) {
      setScopeFilter("All");
      setPage(0);
    }
  }, [me, showTeamScope, activeFilterSeason, scopeFilter]);

  const matchedById = useMemo(() => {
    const m = new Map<string, LightRouteActivity>();
    if (!lightRoutes) return m;
    for (const act of activities) {
      const found = matchActivityFromIndex(act, routeIndex);
      if (found) m.set(act.id, found);
    }
    return m;
  }, [activities, lightRoutes, routeIndex]);

  const sportOptions = useMemo(
    () => Array.from(new Set(yearScoped.map((a) => a.type))).sort(),
    [yearScoped],
  );
  const monthOptions = useMemo(
    () => Array.from(new Set(yearScoped.map((a) => a.month))).sort((a, b) => b.localeCompare(a)),
    [yearScoped],
  );

  useEffect(() => {
    if (sportFilter !== "All" && !sportOptions.includes(sportFilter)) {
      setSportFilter("All");
      setPage(0);
    }
  }, [sportFilter, sportOptions]);

  useEffect(() => {
    if (monthFilter !== "All" && !monthOptions.includes(monthFilter)) {
      setMonthFilter("All");
      setPage(0);
    }
  }, [monthFilter, monthOptions]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return yearScoped.filter((a) => {
      if (scopeFilter === "Me") {
        if (!me || a.name !== me) return false;
      } else if (scopeFilter !== "All" && a.team !== scopeFilter) {
        return false;
      }
      if (sportFilter !== "All" && a.type !== sportFilter) return false;
      if (monthFilter !== "All" && a.month !== monthFilter) return false;
      if (q) {
        const title = matchedById.get(a.id)?.title ?? "";
        if (
          !a.name.toLowerCase().includes(q) &&
          !a.type.toLowerCase().includes(q) &&
          !a.team.toLowerCase().includes(q) &&
          !a.dateStr.includes(q) &&
          !title.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [yearScoped, query, scopeFilter, me, sportFilter, monthFilter, matchedById]);

  const totals = useMemo(() => {
    let effort = 0;
    let km = 0;
    for (const a of filtered) {
      effort += a.effort;
      km += a.distanceKm;
    }
    return { effort, km };
  }, [filtered]);

  const sorted = useMemo(() => {
    const copy = [...filtered];
    copy.sort((a, b) => {
      const diff =
        sortKey === "dateStr" ? a.dateStr.localeCompare(b.dateStr) : a[sortKey] - b[sortKey];
      return sortDir === "desc" ? -diff : diff;
    });
    return copy;
  }, [filtered, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = sorted.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    else {
      setSortKey(key);
      setSortDir("desc");
    }
    setPage(0);
  };

  const scopeOptions = [
    { value: "All", label: "All" },
    ...(me ? [{ value: "Me", label: "Me" }] : []),
    ...(showTeamScope && activeFilterSeason
      ? activeFilterSeason.teams.map((t) => ({ value: t.id, label: t.shortLabel }))
      : []),
  ];

  const SortIcon = ({ col }: { col: SortKey }) =>
    sortKey === col ? (
      sortDir === "desc" ? (
        <ArrowDown className="inline h-3 w-3" />
      ) : (
        <ArrowUp className="inline h-3 w-3" />
      )
    ) : null;

  return (
    <div className="border-b border-[var(--border)] bg-[var(--surface)] lg:border-x">
      {/* Header */}
      <div className="border-b border-[var(--border)] px-4 py-4 sm:px-6">
        <h1 className="text-xl font-bold tracking-tight text-[var(--text)] sm:text-2xl">
          Activities
        </h1>
        <p className="mt-0.5 text-xs tabular-nums text-[var(--text-muted)]">
          {filtered.length.toLocaleString("en-US")}{" "}
          {filtered.length === 1 ? "activity" : "activities"} ·{" "}
          {Math.round(totals.km).toLocaleString("en-US")} km · {formatEffort(totals.effort)} effort
        </p>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2.5 border-b border-[var(--border)] px-4 py-3 sm:px-6">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-subtle)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
            placeholder="Search athlete, sport, or route..."
            className="h-[32px] w-full rounded-[3px] border border-[var(--border)] bg-[var(--bg)] pl-8 pr-3 text-xs text-[var(--text)] placeholder:text-[var(--text-subtle)] focus:border-[var(--border-strong)] focus:outline-none"
          />
        </div>

        {scopeOptions.length > 1 && (
          <SegmentedControl
            value={scopeFilter}
            onChange={(t) => {
              setScopeFilter(t);
              setPage(0);
            }}
            options={scopeOptions}
          />
        )}

        {yearOptions.length > 1 && (
          <Select
            ariaLabel="Filter by year"
            value={yearFilter}
            onChange={(val) => {
              setYearFilter(val);
              setPage(0);
            }}
            options={[
              { value: "All", label: "All Years" },
              ...yearOptions.map((y) => ({ value: String(y), label: String(y) })),
            ]}
          />
        )}

        <Select
          ariaLabel="Filter by sport"
          value={sportFilter}
          onChange={(val) => {
            setSportFilter(val);
            setPage(0);
          }}
          options={[
            { value: "All", label: "All Sports" },
            ...sportOptions.map((sp) => ({ value: sp, label: sp })),
          ]}
        />

        <Select
          ariaLabel="Filter by month"
          value={monthFilter}
          onChange={(val) => {
            setMonthFilter(val);
            setPage(0);
          }}
          options={[
            { value: "All", label: "All Months" },
            ...monthOptions.map((ym) => {
              const [y, m] = ym.split("-");
              return {
                value: ym,
                label: `${MONTH_SHORT[Number(m) - 1]} ${y}`,
              };
            }),
          ]}
        />
      </div>

      {sorted.length === 0 ? (
        <div className="p-4 sm:p-6">
          <EmptyState message="No matching activities found." />
        </div>
      ) : (
        <>
          {/* Mobile clean 2-line rows */}
          <div className="divide-y divide-[var(--border)] sm:hidden">
            {pageRows.map((a) => {
              const route = matchedById.get(a.id) ?? null;
              const rowSeason = getSeason(a.year);
              const c = getTeamColor(a.team, isDark, rowSeason);
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() =>
                    onSelectActivity
                      ? onSelectActivity(a, route, rowSeason)
                      : onOpenAthlete(a.name, a.year)
                  }
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <AthleteAvatar name={a.name} color={c} size="md" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] font-semibold text-[var(--text)]">
                          {route?.title || a.type}
                        </span>
                        {route && <MapPin className="h-3 w-3 shrink-0 text-[var(--text-subtle)]" />}
                      </div>
                      <div className="truncate text-[11px] tabular-nums text-[var(--text-subtle)]">
                        {a.name} · {formatDateDisplay(a.dateStr)} · {a.distanceKm.toFixed(1)} km
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 text-[13px] font-bold tabular-nums text-[var(--text)]">
                    {a.effort.toFixed(2)}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Desktop full sortable table */}
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--bg)]/55 text-[11px] font-medium text-[var(--text-subtle)]">
                  <th
                    className="cursor-pointer py-2.5 pl-6 pr-4"
                    onClick={() => toggleSort("dateStr")}
                  >
                    Date <SortIcon col="dateStr" />
                  </th>
                  <th className="py-2.5 pr-4">Athlete</th>
                  <th className="py-2.5 pr-4">Activity</th>
                  <th
                    className="cursor-pointer py-2.5 pr-4 text-right"
                    onClick={() => toggleSort("distanceKm")}
                  >
                    Distance <SortIcon col="distanceKm" />
                  </th>
                  <th
                    className="cursor-pointer py-2.5 pr-4 text-right"
                    onClick={() => toggleSort("timeMin")}
                  >
                    Duration <SortIcon col="timeMin" />
                  </th>
                  <th
                    className="cursor-pointer py-2.5 pr-4 text-right"
                    onClick={() => toggleSort("pace")}
                  >
                    Pace <SortIcon col="pace" />
                  </th>
                  <th
                    className="cursor-pointer py-2.5 pr-4 text-right"
                    onClick={() => toggleSort("elevationM")}
                  >
                    Elev <SortIcon col="elevationM" />
                  </th>
                  <th
                    className="cursor-pointer py-2.5 pl-2 pr-6 text-right"
                    onClick={() => toggleSort("effort")}
                  >
                    Effort <SortIcon col="effort" />
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {pageRows.map((a) => {
                  const route = matchedById.get(a.id) ?? null;
                  const rowSeason = getSeason(a.year);
                  const color = getTeamColor(a.team, isDark, rowSeason);
                  return (
                    <tr
                      key={a.id}
                      onClick={() =>
                        onSelectActivity
                          ? onSelectActivity(a, route, rowSeason)
                          : onOpenAthlete(a.name, a.year)
                      }
                      className="cursor-pointer transition-colors hover:bg-[var(--surface-hover)]"
                    >
                      <td className="whitespace-nowrap py-2.5 pl-6 pr-4 text-[11.5px] tabular-nums text-[var(--text-muted)]">
                        {formatDateDisplay(a.dateStr)}
                      </td>
                      <td className="py-2.5 pr-4">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenAthlete(a.name, a.year);
                          }}
                          className="inline-flex items-center gap-2 font-semibold text-[var(--text)] hover:underline"
                        >
                          <AthleteAvatar name={a.name} color={color} size="sm" />
                          <span>{a.name}</span>
                        </button>
                      </td>
                      <td className="py-2.5 pr-4">
                        <div className="flex items-center gap-1.5 text-[var(--text)]">
                          <span className="max-w-[200px] truncate font-medium">
                            {route?.title || a.type}
                          </span>
                          {route && (
                            <MapPin
                              className="h-3 w-3 shrink-0 text-[var(--text-subtle)]"
                              aria-label="Has GPS route"
                            />
                          )}
                        </div>
                        {route?.title && (
                          <div className="text-[10.5px] text-[var(--text-subtle)]">{a.type}</div>
                        )}
                      </td>
                      <td className="py-2.5 pr-4 text-right tabular-nums text-[var(--text)]">
                        {a.distanceKm.toFixed(2)} km
                      </td>
                      <td className="py-2.5 pr-4 text-right tabular-nums text-[var(--text-muted)]">
                        {formatDuration(a.timeMin)}
                      </td>
                      <td className="py-2.5 pr-4 text-right tabular-nums text-[var(--text-muted)]">
                        {formatPace(a.pace)}
                      </td>
                      <td className="py-2.5 pr-4 text-right tabular-nums text-[var(--text-muted)]">
                        {a.elevationM > 0
                          ? `+${Math.round(a.elevationM).toLocaleString("en-US")} m`
                          : "—"}
                      </td>
                      <td className="py-2.5 pl-2 pr-6 text-right font-bold tabular-nums text-[var(--text)]">
                        {a.effort.toFixed(2)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-[var(--border)] px-4 py-3 text-xs text-[var(--text-muted)] sm:px-6">
            <span className="tabular-nums">
              {safePage * PAGE_SIZE + 1}–{Math.min((safePage + 1) * PAGE_SIZE, sorted.length)} of{" "}
              {sorted.length.toLocaleString("en-US")}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="inline-flex h-7 w-7 items-center justify-center rounded-[3px] border border-[var(--border)] disabled:opacity-40"
                aria-label="Previous page"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-2 tabular-nums">
                {safePage + 1} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages - 1}
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                className="inline-flex h-7 w-7 items-center justify-center rounded-[3px] border border-[var(--border)] disabled:opacity-40"
                aria-label="Next page"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
