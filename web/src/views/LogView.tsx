import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Card, EmptyState, SegmentedControl, Select } from "../components/ui";
import { MONTH_SHORT } from "../lib/constants";
import type { Activity } from "../lib/data";
import { formatDateDisplay, formatDuration, formatEffort, formatPace } from "../lib/metrics";
import { type SeasonConfig, getTeamColor } from "../lib/seasons";

interface LogViewProps {
  yearActivities: Activity[];
  season: SeasonConfig;
  isDark: boolean;
  me?: string | null;
  onOpenAthlete: (athlete: string) => void;
}

type SortKey = "dateStr" | "distanceKm" | "timeMin" | "pace" | "elevationM" | "effort";
const PAGE_SIZE = 25;

export function LogView({ yearActivities, season, isDark, me = null, onOpenAthlete }: LogViewProps) {
  const [query, setQuery] = useState("");
  const [scopeFilter, setScopeFilter] = useState<string>("All");
  const [sportFilter, setSportFilter] = useState("All");
  const [monthFilter, setMonthFilter] = useState("All");
  const [sortKey, setSortKey] = useState<SortKey>("dateStr");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (!me && scopeFilter === "Me") {
      setScopeFilter("All");
      setPage(0);
    } else if (
      scopeFilter !== "All" &&
      scopeFilter !== "Me" &&
      !season.teams.some((t) => t.id === scopeFilter)
    ) {
      setScopeFilter("All");
      setPage(0);
    }
  }, [me, scopeFilter, season.teams]);

  const sportOptions = useMemo(
    () => Array.from(new Set(yearActivities.map((a) => a.type))).sort(),
    [yearActivities],
  );
  const monthOptions = useMemo(
    () => Array.from(new Set(yearActivities.map((a) => a.monthNum))).sort((a, b) => b - a),
    [yearActivities],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return yearActivities.filter((a) => {
      if (scopeFilter === "Me") {
        if (!me || a.name !== me) return false;
      } else if (scopeFilter !== "All" && a.team !== scopeFilter) {
        return false;
      }
      if (sportFilter !== "All" && a.type !== sportFilter) return false;
      if (monthFilter !== "All" && String(a.monthNum) !== monthFilter) return false;
      if (
        q &&
        !a.name.toLowerCase().includes(q) &&
        !a.type.toLowerCase().includes(q) &&
        !a.team.toLowerCase().includes(q) &&
        !a.dateStr.includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [yearActivities, query, scopeFilter, me, sportFilter, monthFilter]);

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
      const diff = sortKey === "dateStr" ? a.dateStr.localeCompare(b.dateStr) : a[sortKey] - b[sortKey];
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

  const SortIcon = ({ col }: { col: SortKey }) =>
    sortKey === col ? (
      sortDir === "desc" ? (
        <ArrowDown className="inline h-3 w-3" />
      ) : (
        <ArrowUp className="inline h-3 w-3" />
      )
    ) : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--text)] sm:text-2xl">
            Activity Log
          </h1>
          <p className="mt-0.5 font-mono-num text-xs text-[var(--text-muted)]">
            {filtered.length.toLocaleString("en-US")} {filtered.length === 1 ? "activity" : "activities"} ·{" "}
            {Math.round(totals.km).toLocaleString("en-US")} km · {formatEffort(totals.effort)} effort
          </p>
        </div>
      </div>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-subtle)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
              placeholder="Search athlete, sport, or date..."
              className="h-[34px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] pl-8 pr-3 text-xs text-[var(--text)] placeholder:text-[var(--text-subtle)] focus:border-[var(--border-strong)] focus:outline-none"
            />
          </div>

          <SegmentedControl
            value={scopeFilter}
            onChange={(t) => {
              setScopeFilter(t);
              setPage(0);
            }}
            options={[
              { value: "All", label: "All" },
              ...(me ? [{ value: "Me", label: "Me" }] : []),
              ...season.teams.map((t) => ({ value: t.id, label: t.shortLabel })),
            ]}
          />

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
              ...monthOptions.map((m) => ({
                value: String(m),
                label: `${MONTH_SHORT[m - 1]} ${season.year}`,
              })),
            ]}
          />
        </div>

        {sorted.length === 0 ? (
          <EmptyState message="No matching activities found." />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border)] font-mono-num text-[10px] font-medium uppercase tracking-wider text-[var(--text-subtle)]">
                    <th className="cursor-pointer py-2 pr-4" onClick={() => toggleSort("dateStr")}>
                      Date <SortIcon col="dateStr" />
                    </th>
                    <th className="py-2 pr-4">Athlete</th>
                    <th className="py-2 pr-4">Type</th>
                    <th className="cursor-pointer py-2 pr-4 text-right" onClick={() => toggleSort("distanceKm")}>
                      Distance <SortIcon col="distanceKm" />
                    </th>
                    <th className="cursor-pointer py-2 pr-4 text-right" onClick={() => toggleSort("timeMin")}>
                      Duration <SortIcon col="timeMin" />
                    </th>
                    <th className="cursor-pointer py-2 pr-4 text-right" onClick={() => toggleSort("pace")}>
                      Pace <SortIcon col="pace" />
                    </th>
                    <th className="cursor-pointer py-2 pr-4 text-right" onClick={() => toggleSort("elevationM")}>
                      Elev <SortIcon col="elevationM" />
                    </th>
                    <th className="cursor-pointer py-2 text-right" onClick={() => toggleSort("effort")}>
                      Effort <SortIcon col="effort" />
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {pageRows.map((a) => (
                    <tr key={a.id} className="transition-colors hover:bg-[var(--surface-subtle)]">
                      <td className="font-mono-num py-2.5 pr-4 text-[11px] text-[var(--text-muted)]">
                        {formatDateDisplay(a.dateStr)}
                      </td>
                      <td className="py-2.5 pr-4">
                        <button
                          type="button"
                          onClick={() => onOpenAthlete(a.name)}
                          className="inline-flex items-center gap-2 font-medium text-[var(--text)] hover:underline"
                        >
                          <span
                            className="h-3 w-[3px] rounded-full"
                            style={{ backgroundColor: getTeamColor(a.team, isDark, season) }}
                          />
                          {a.name}
                        </button>
                      </td>
                      <td className="py-2.5 pr-4 text-[var(--text-muted)]">{a.type}</td>
                      <td className="py-2.5 pr-4 text-right tabular-nums text-[var(--text)]">
                        {a.distanceKm.toFixed(2)} km
                      </td>
                      <td className="py-2.5 pr-4 text-right tabular-nums text-[var(--text-muted)]">
                        {formatDuration(a.timeMin)}
                      </td>
                      <td className="font-mono-num py-2.5 pr-4 text-right text-[11px] text-[var(--text-muted)]">
                        {formatPace(a.pace)}
                      </td>
                      <td className="py-2.5 pr-4 text-right tabular-nums text-[var(--text-muted)]">
                        {Math.round(a.elevationM).toLocaleString("en-US")} m
                      </td>
                      <td className="py-2.5 text-right font-semibold tabular-nums text-[var(--text)]">
                        {a.effort.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between border-t border-[var(--border)] pt-3 text-xs text-[var(--text-muted)]">
              <span className="font-mono-num text-[11px]">
                {safePage * PAGE_SIZE + 1}–{Math.min((safePage + 1) * PAGE_SIZE, sorted.length)} of{" "}
                {sorted.length.toLocaleString("en-US")}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border)] disabled:opacity-40"
                  aria-label="Previous page"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="font-mono-num px-2 text-[11px]">
                  {safePage + 1} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages - 1}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border)] disabled:opacity-40"
                  aria-label="Next page"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
