import { memo, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { AthleteAvatar } from "./AthleteAvatar";
import { SegmentedControl } from "./ui";
import { type Activity, addDays, daysBetween, getIsoWeekday } from "../lib/data";
import { formatDateDisplay, formatDuration, formatEffort, formatMonthShort } from "../lib/metrics";
import {
  type SeasonConfig,
  getTeamColor,
  getTeamMatrixRamp,
  getTeamShortLabel,
  isTeamSeason,
} from "../lib/seasons";

type MatrixMode = "balance" | "All" | "Me" | string;

interface MatrixCell {
  dateStr: string;
  weekIdx: number;
  weekday: number;
  effortByTeam: Record<string, number>;
  meEffort: number;
  totalEffort: number;
  distanceKm: number;
  meDistanceKm: number;
  sessions: Activity[];
}

interface ActivityMatrixProps {
  yearActivities: Activity[];
  season: SeasonConfig;
  todayStr: string;
  isDark: boolean;
  me?: string | null;
  onOpenAthlete: (athlete: string) => void;
  onSelectActivity?: (activity: Activity) => void;
}

export const ActivityMatrix = memo(function ActivityMatrix({
  yearActivities,
  season,
  todayStr,
  isDark,
  me = null,
  onOpenAthlete,
  onSelectActivity,
}: ActivityMatrixProps) {
  const hasTeams = isTeamSeason(season);
  const [mode, setMode] = useState<MatrixMode>(() => (hasTeams ? "balance" : "All"));
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const teamA = season.teams[0];
  const teamB = season.teams[1];
  const teamAId = teamA?.id ?? "";
  const teamBId = teamB?.id ?? "";
  const teamALabel = teamA ? getTeamShortLabel(teamA.id, season) : "Team A";
  const teamBLabel = teamB ? getTeamShortLabel(teamB.id, season) : "Team B";

  useEffect(() => {
    setMode(hasTeams ? "balance" : "All");
    setSelectedDate(null);
  }, [season.year, hasTeams]);

  useEffect(() => {
    const fallback: MatrixMode = hasTeams ? "balance" : "All";
    if (!me && mode === "Me") {
      setMode(fallback);
    } else if (!hasTeams && mode !== "All" && mode !== "Me") {
      setMode("All");
    } else if (
      hasTeams &&
      mode !== "balance" &&
      mode !== "All" &&
      mode !== "Me" &&
      !season.teams.some((t) => t.id === mode)
    ) {
      setMode(fallback);
    }
  }, [me, mode, season.teams, hasTeams]);

  const teamAColor = teamAId ? getTeamColor(teamAId, isDark, season) : isDark ? "#F97316" : "#EA580C";
  const teamBColor = teamBId ? getTeamColor(teamBId, isDark, season) : isDark ? "#3B82F6" : "#2563EB";

  const myTeam = useMemo(() => {
    if (!me) return null;
    return yearActivities.find((a) => a.name === me)?.team ?? null;
  }, [yearActivities, me]);

  const matrix = useMemo(() => {
    const byDate = new Map<
      string,
      { byTeam: Record<string, number>; me: number; total: number; dist: number; meDist: number; sessions: Activity[] }
    >();

    for (const a of yearActivities) {
      let bucket = byDate.get(a.dateStr);
      if (!bucket) {
        bucket = { byTeam: {}, me: 0, total: 0, dist: 0, meDist: 0, sessions: [] };
        byDate.set(a.dateStr, bucket);
      }
      bucket.byTeam[a.team] = (bucket.byTeam[a.team] ?? 0) + a.effort;
      if (me && a.name === me) {
        bucket.me += a.effort;
        bucket.meDist += a.distanceKm;
      }
      bucket.total += a.effort;
      bucket.dist += a.distanceKm;
      bucket.sessions.push(a);
    }

    const latest = yearActivities.reduce(
      (max, a) => (a.dateStr > max ? a.dateStr : max),
      todayStr < season.end ? todayStr : season.end,
    );
    const gridEnd = latest > season.start ? latest : season.end;
    const firstMonday = addDays(season.start, -getIsoWeekday(season.start));

    const cells: MatrixCell[] = [];
    const cellMap = new Map<string, MatrixCell>();
    const monthLabels: Array<{ weekIdx: number; label: string }> = [];
    const seenMonth = new Set<string>();

    let maxTotal = 0;
    const maxByTeam: Record<string, number> = {};
    let maxMe = 0;
    let maxMargin = 0;
    let activeDays = 0;
    let meActiveDays = 0;
    let teamADaysWon = 0;
    let teamBDaysWon = 0;
    let peakDay: MatrixCell | null = null;
    let peakMeDay: MatrixCell | null = null;

    const totalSpan = Math.min(370, daysBetween(season.start, gridEnd));
    for (let i = 0; i <= totalSpan; i++) {
      const d = addDays(season.start, i);
      const weekIdx = Math.floor(daysBetween(firstMonday, d) / 7);
      const weekday = getIsoWeekday(d);
      const info = byDate.get(d);

      const effortByTeam: Record<string, number> = info ? { ...info.byTeam } : {};
      const aEff = effortByTeam[teamAId] ?? 0;
      const bEff = effortByTeam[teamBId] ?? 0;
      const mEff = info?.me ?? 0;
      const tot = info?.total ?? 0;
      const dist = info?.dist ?? 0;
      const mDist = info?.meDist ?? 0;
      const sessions = info
        ? [...info.sessions].sort((a, b) => b.effort - a.effort)
        : [];

      if (tot > 0) activeDays++;
      if (mEff > 0 || (me && sessions.some((s) => s.name === me))) meActiveDays++;
      for (const t of season.teams) {
        const eff = effortByTeam[t.id] ?? 0;
        if (eff > (maxByTeam[t.id] ?? 0)) maxByTeam[t.id] = eff;
      }
      if (mEff > maxMe) maxMe = mEff;
      if (tot > maxTotal) maxTotal = tot;
      const margin = Math.abs(aEff - bEff);
      if (margin > maxMargin) maxMargin = margin;
      if (aEff > bEff + 0.01) teamADaysWon++;
      else if (bEff > aEff + 0.01) teamBDaysWon++;

      const mKey = d.slice(0, 7);
      if (!seenMonth.has(mKey)) {
        seenMonth.add(mKey);
        monthLabels.push({ weekIdx, label: formatMonthShort(Number(d.slice(5, 7))) });
      }

      const cell: MatrixCell = {
        dateStr: d,
        weekIdx,
        weekday,
        effortByTeam,
        meEffort: mEff,
        totalEffort: tot,
        distanceKm: dist,
        meDistanceKm: mDist,
        sessions,
      };
      if (!peakDay || cell.totalEffort > peakDay.totalEffort) peakDay = cell;
      if (!peakMeDay || cell.meEffort > peakMeDay.meEffort) peakMeDay = cell;
      cells.push(cell);
      cellMap.set(d, cell);
    }

    const weeks = cells.length > 0 ? cells[cells.length - 1].weekIdx + 1 : 0;
    const restDays = cells.length - activeDays;
    return {
      cells,
      cellMap,
      weeks,
      monthLabels,
      maxTotal: maxTotal || 1,
      maxByTeam,
      maxMe: maxMe || 1,
      maxMargin: maxMargin || 1,
      activeDays,
      meActiveDays,
      restDays,
      teamADaysWon,
      teamBDaysWon,
      peakDay,
      peakMeDay,
    };
  }, [yearActivities, todayStr, me, season, teamAId, teamBId]);

  const emptyColor = isDark ? "#151a23" : "#edf0f5";
  const teamARamp = teamAId
    ? getTeamMatrixRamp(teamAId, isDark, season)
    : isDark
      ? (["#431407", "#9a3412", "#ea580c", "#fb923c"] as [string, string, string, string])
      : (["#ffedd5", "#fdba74", "#f97316", "#c2410c"] as [string, string, string, string]);
  const teamBRamp = teamBId
    ? getTeamMatrixRamp(teamBId, isDark, season)
    : isDark
      ? (["#172554", "#1d4ed8", "#3b82f6", "#60a5fa"] as [string, string, string, string])
      : (["#dbeafe", "#93c5fd", "#3b82f6", "#1d4ed8"] as [string, string, string, string]);
  const allScale = isDark
    ? ["#0c2d48", "#0369a1", "#0ea5e9", "#38bdf8"]
    : ["#e0f2fe", "#7dd3fc", "#0284c7", "#075985"];

  const stepIndex = (ratio: number): number =>
    ratio < 0.18 ? 0 : ratio < 0.4 ? 1 : ratio < 0.68 ? 2 : 3;

  const meScale = myTeam ? getTeamMatrixRamp(myTeam, isDark, season) : allScale;

  const cellColor = (cell: MatrixCell): string => {
    if (mode === "balance") {
      if (cell.totalEffort <= 0) return emptyColor;
      const diff = (cell.effortByTeam[teamAId] ?? 0) - (cell.effortByTeam[teamBId] ?? 0);
      if (Math.abs(diff) < 0.01) return isDark ? "#52525b" : "#a1a1aa";
      const ratio = Math.min(1, Math.abs(diff) / (matrix.maxMargin * 0.72));
      return diff > 0 ? teamARamp[stepIndex(ratio)] : teamBRamp[stepIndex(ratio)];
    }
    if (mode === "Me") {
      const hasMeSession = Boolean(me && cell.sessions.some((s) => s.name === me));
      if (cell.meEffort <= 0 && !hasMeSession) return emptyColor;
      return meScale[stepIndex(Math.max(0.05, cell.meEffort / (matrix.maxMe * 0.85)))];
    }
    if (mode !== "All") {
      const eff = cell.effortByTeam[mode] ?? 0;
      if (eff <= 0) return emptyColor;
      const ramp = getTeamMatrixRamp(mode, isDark, season);
      const maxVal = matrix.maxByTeam[mode] || 1;
      return ramp[stepIndex(eff / (maxVal * 0.85))];
    }
    if (cell.totalEffort <= 0) return emptyColor;
    return allScale[stepIndex(cell.totalEffort / (matrix.maxTotal * 0.85))];
  };

  const inspectCell = selectedDate ? matrix.cellMap.get(selectedDate) ?? null : null;
  const hoverCell = hoveredDate ? matrix.cellMap.get(hoveredDate) ?? null : null;

  const stepDay = (delta: number) => {
    if (!selectedDate) return;
    const next = addDays(selectedDate, delta);
    if (matrix.cellMap.has(next)) setSelectedDate(next);
  };

  const mutedText = isDark ? "#a1a1aa" : "#71717a";
  const strokeHover = isDark ? "#fafafa" : "#09090b";

  const step = 16;
  const cellSize = 13;
  const labelLeft = 30;
  const labelTop = 18;
  const vbW = labelLeft + matrix.weeks * step;
  const vbH = labelTop + 7 * step;

  const subtitle = hoverCell
    ? mode === "balance"
      ? `${formatDateDisplay(hoverCell.dateStr)} · ${teamALabel} ${formatEffort(hoverCell.effortByTeam[teamAId] ?? 0)} vs ${teamBLabel} ${formatEffort(hoverCell.effortByTeam[teamBId] ?? 0)}${hoverCell.totalEffort > 0 ? ` · ${hoverCell.sessions.length} ${hoverCell.sessions.length === 1 ? "session" : "sessions"}` : " · Rest day"}`
      : mode === "Me"
        ? `${formatDateDisplay(hoverCell.dateStr)} · ${formatEffort(hoverCell.meEffort)} effort · ${hoverCell.meDistanceKm.toFixed(1)} km`
        : `${formatDateDisplay(hoverCell.dateStr)} · ${formatEffort(mode === "All" ? hoverCell.totalEffort : (hoverCell.effortByTeam[mode] ?? 0))} effort · ${hoverCell.distanceKm.toFixed(1)} km`
    : mode === "balance"
      ? "Daily team lead. Click a day to see activities."
      : "Click a day to see activities.";

  const modeOptions = hasTeams
    ? [
        { value: "balance", label: "Balance" },
        { value: "All", label: "All" },
        ...(me ? [{ value: "Me", label: "Me" }] : []),
        ...season.teams.map((t) => ({ value: t.id, label: t.shortLabel })),
      ]
    : [
        { value: "All", label: "All" },
        ...(me ? [{ value: "Me", label: "Me" }] : []),
      ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0">
          <h2 className="text-sm font-bold tracking-tight text-[var(--text)]">Effort Heatmap</h2>
          <p className="mt-0.5 truncate text-xs tabular-nums text-[var(--text-muted)]">{subtitle}</p>
        </div>
        {modeOptions.length > 1 && (
          <SegmentedControl
            value={mode}
            onChange={setMode}
            options={modeOptions}
          />
        )}
      </div>

      <div className="overflow-x-auto pb-1">
        <svg
          viewBox={`0 0 ${vbW} ${vbH}`}
          className="block w-full min-w-[660px]"
          onMouseLeave={() => setHoveredDate(null)}
          role="img"
          aria-label="Full-year daily activity matrix"
        >
          {matrix.monthLabels.map((ml) => (
            <text
              key={`${ml.weekIdx}-${ml.label}`}
              x={labelLeft + ml.weekIdx * step}
              y={12}
              fontSize={9.5}
              fill={mutedText}
            >
              {ml.label}
            </text>
          ))}
          {[
            { row: 0, label: "Mon" },
            { row: 2, label: "Wed" },
            { row: 4, label: "Fri" },
          ].map((dl) => (
            <text
              key={dl.label}
              x={labelLeft - 6}
              y={labelTop + dl.row * step + cellSize * 0.78}
              textAnchor="end"
              fontSize={9}
              fill={mutedText}
            >
              {dl.label}
            </text>
          ))}
          {matrix.cells.map((c) => {
            const isSelected = selectedDate === c.dateStr;
            const isHovered = hoveredDate === c.dateStr;
            return (
              <rect
                key={c.dateStr}
                x={labelLeft + c.weekIdx * step}
                y={labelTop + c.weekday * step}
                width={cellSize}
                height={cellSize}
                rx={2.5}
                fill={cellColor(c)}
                stroke={isSelected || isHovered ? strokeHover : "none"}
                strokeWidth={isSelected ? 1.8 : isHovered ? 1.2 : 0}
                className="cursor-pointer transition-opacity"
                onMouseEnter={() => setHoveredDate(c.dateStr)}
                onClick={() =>
                  setSelectedDate((cur) => (cur === c.dateStr ? null : c.dateStr))
                }
              />
            );
          })}
        </svg>
      </div>

      {/* Footer summary + color legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5 text-[11px] tabular-nums text-[var(--text-muted)]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            <strong className="text-[var(--text)]">
              {mode === "Me" ? matrix.meActiveDays : matrix.activeDays}
            </strong>{" "}
            active days
          </span>
          {mode === "balance" ? (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: teamAColor }} />
                {teamALabel} won <strong className="text-[var(--text)]">{matrix.teamADaysWon}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: teamBColor }} />
                {teamBLabel} won <strong className="text-[var(--text)]">{matrix.teamBDaysWon}</strong>
              </span>
            </>
          ) : mode === "Me" ? (
            matrix.peakMeDay && matrix.peakMeDay.meEffort > 0 ? (
              <span>
                Peak:{" "}
                <strong className="text-[var(--text)]">
                  {formatDateDisplay(matrix.peakMeDay.dateStr)} ({formatEffort(matrix.peakMeDay.meEffort)})
                </strong>
              </span>
            ) : null
          ) : (
            <>
              <span>
                <strong className="text-[var(--text)]">{matrix.restDays}</strong> rest days
              </span>
              {matrix.peakDay && (
                <span>
                  Peak:{" "}
                  <strong className="text-[var(--text)]">
                    {formatDateDisplay(matrix.peakDay.dateStr)} ({formatEffort(matrix.peakDay.totalEffort)})
                  </strong>
                </span>
              )}
            </>
          )}
        </div>

        {mode === "balance" ? (
          <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--text-subtle)]">
            <span>{teamBLabel}</span>
            {[...teamBRamp].reverse().map((c, i) => (
              <span key={`b-${i}`} className="h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: c }} />
            ))}
            <span className="h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: emptyColor }} title="Even / No activity" />
            {teamARamp.map((c, i) => (
              <span key={`o-${i}`} className="h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: c }} />
            ))}
            <span>{teamALabel}</span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--text-subtle)]">
            <span>Less</span>
            <span className="h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: emptyColor }} />
            {(mode === "Me"
              ? meScale
              : mode !== "All"
                ? getTeamMatrixRamp(mode, isDark, season)
                : allScale
            ).map((c, i) => (
              <span key={`s-${i}`} className="h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: c }} />
            ))}
            <span>More</span>
          </div>
        )}
      </div>

      {/* Inline Click-to-Inspect Day Panel */}
      {inspectCell && (
        <div className="rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="text-sm font-semibold text-[var(--text)]">
                {formatDateDisplay(inspectCell.dateStr)}
              </h3>
              <span className="tabular-nums text-[11px] text-[var(--text-muted)]">
                {hasTeams
                  ? season.teams
                      .map((t) => `${t.shortLabel} ${formatEffort(inspectCell.effortByTeam[t.id] ?? 0)}`)
                      .join(" · ")
                  : `${formatEffort(inspectCell.totalEffort)} effort · ${inspectCell.sessions.length} ${inspectCell.sessions.length === 1 ? "session" : "sessions"}`}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => stepDay(-1)}
                disabled={!matrix.cellMap.has(addDays(inspectCell.dateStr, -1))}
                aria-label="Previous day"
                className="inline-flex h-7 w-7 items-center justify-center rounded-[3px] border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => stepDay(1)}
                disabled={!matrix.cellMap.has(addDays(inspectCell.dateStr, 1))}
                aria-label="Next day"
                className="inline-flex h-7 w-7 items-center justify-center rounded-[3px] border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setSelectedDate(null)}
                aria-label="Close day inspector"
                className="ml-1 inline-flex h-7 w-7 items-center justify-center rounded-[3px] border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {(() => {
            const displaySessions =
              mode === "Me" && me
                ? inspectCell.sessions.filter((a) => a.name === me)
                : inspectCell.sessions;
            return displaySessions.length === 0 ? (
              <div className="py-4 text-center text-xs text-[var(--text-subtle)]">
                {mode === "Me"
                  ? "No personal activities logged on this day."
                  : "No activities logged on this day."}
              </div>
            ) : (
              <div className="mt-2 max-h-56 divide-y divide-[var(--border)] overflow-y-auto">
                {displaySessions.map((a) => (
                  <div
                    key={a.id}
                    role={onSelectActivity ? "button" : undefined}
                    tabIndex={onSelectActivity ? 0 : undefined}
                    onClick={onSelectActivity ? () => onSelectActivity(a) : undefined}
                    onKeyDown={
                      onSelectActivity
                        ? (e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onSelectActivity(a);
                            }
                          }
                        : undefined
                    }
                    className={`flex items-center justify-between gap-3 rounded-[2px] px-1.5 py-2 text-xs transition-colors ${
                      onSelectActivity ? "cursor-pointer hover:bg-[var(--surface-hover)]" : ""
                    } ${me && a.name === me && mode !== "Me" ? "bg-[var(--surface)]/70" : ""}`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <AthleteAvatar
                        name={a.name}
                        color={getTeamColor(a.team, isDark, season)}
                        size="sm"
                      />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenAthlete(a.name);
                        }}
                        className="truncate font-semibold text-[var(--text)] hover:underline"
                      >
                        {a.name}
                      </button>
                      <span className="text-[var(--text-muted)]">{a.type}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-3 tabular-nums">
                      <span className="hidden text-[var(--text-muted)] sm:inline">
                        {a.distanceKm.toFixed(1)} km · {formatDuration(a.timeMin)}
                      </span>
                      <span className="tabular-nums font-semibold text-[var(--text)]">
                        {a.effort.toFixed(1)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
});
