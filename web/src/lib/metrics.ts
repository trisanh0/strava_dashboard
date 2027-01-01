import {
  DAYS_OF_WEEK,
  DISTANCE_LANDMARKS,
  type DistanceLandmark,
  MONTH_SHORT,
  N_SIMULATIONS,
} from "./constants";
import { type Activity, addDays, daysBetween, getIsoWeekday } from "./data";
import type { SeasonConfig } from "./seasons";

export interface FilterState {
  startDate: string;
  endDate: string;
  preset: string;
  teams: string[];
  types: string[];
  names: string[];
}

export interface FilteredScopes {
  filtered: Activity[];
  history: Activity[];
  athleteScope: Activity[];
}

export function formatEffort(val: number, decimals = 1): string {
  return val.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatDuration(totalMinutes: number): string {
  const totalMin = Math.round(Math.max(0, totalMinutes));
  const hoursTotal = Math.floor(totalMin / 60);
  const minutes = totalMin % 60;
  const days = Math.floor(hoursTotal / 24);
  const hours = hoursTotal % 24;
  return days > 0 ? `${days}d ${hours}h` : `${hours}h ${minutes}m`;
}

export function formatPace(minPerKm: number): string {
  if (!Number.isFinite(minPerKm) || minPerKm <= 0) return "-";
  const totalSec = Math.round(minPerKm * 60);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}/km`;
}

export function formatMonthShort(monthNum: number): string {
  return MONTH_SHORT[monthNum - 1] ?? "";
}

export function formatDateDisplay(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  return `${formatMonthShort(m)} ${d}, ${y}`;
}

export function applyFilters(activities: Activity[], filters: FilterState): FilteredScopes {
  const teamSet = new Set(filters.teams);
  const typeSet = new Set(filters.types);
  const nameSet = new Set(filters.names);

  const filtered: Activity[] = [];
  const history: Activity[] = [];
  const athleteScope: Activity[] = [];

  for (const a of activities) {
    const inDate = a.dateStr >= filters.startDate && a.dateStr <= filters.endDate;
    const inType = typeSet.has(a.type);
    const inCat = teamSet.has(a.team) && inType && nameSet.has(a.name);

    if (inCat) history.push(a);
    if (inDate && inType) athleteScope.push(a);
    if (inDate && inCat) filtered.push(a);
  }

  return { filtered, history, athleteScope };
}

export interface JourneyMilestones {
  reached: boolean;
  totalKm: number;
  current: DistanceLandmark;
  nextStop: DistanceLandmark | null;
  waypoints: DistanceLandmark[];
}

export function getDistanceJourneyMilestones(distanceKm: number): JourneyMilestones {
  const surpassed = DISTANCE_LANDMARKS.filter((lm) => lm.km <= distanceKm);
  if (surpassed.length === 0) {
    return {
      reached: false,
      totalKm: distanceKm,
      current: DISTANCE_LANDMARKS[0],
      nextStop: DISTANCE_LANDMARKS[1] ?? null,
      waypoints: [],
    };
  }

  const current = surpassed[surpassed.length - 1];
  const nextStop = DISTANCE_LANDMARKS.find((lm) => lm.km > distanceKm) ?? null;
  const earlier = surpassed.slice(0, -1);

  const waypoints: DistanceLandmark[] = [];
  if (earlier.length > 0 && current.km > 0) {
    const targets = [0.22, 0.44, 0.66, 0.84].map((f) => f * current.km);
    const used = new Set<string>();
    for (const target of targets) {
      let best: DistanceLandmark | null = null;
      let bestDist = Infinity;
      for (const lm of earlier) {
        if (used.has(lm.name)) continue;
        const d = Math.abs(lm.km - target);
        if (d < bestDist) {
          bestDist = d;
          best = lm;
        }
      }
      if (best) {
        used.add(best.name);
        waypoints.push(best);
      }
    }
    waypoints.sort((a, b) => a.km - b.km);
  }

  return { reached: true, totalKm: distanceKm, current, nextStop, waypoints };
}

export interface MonthlyTeamResult {
  month: string;
  monthNum: number;
  monthLabel: string;
  winner: string | null;
  winnerEffort: number;
  runnerUpEffort: number;
  margin: number;
  totals: Record<string, number>;
}

export function computeMonthlyTeamResults(yearActs: Activity[], year: number): MonthlyTeamResult[] {
  const byMonth = new Map<number, Map<string, number>>();
  for (const a of yearActs) {
    let tm = byMonth.get(a.monthNum);
    if (!tm) {
      tm = new Map();
      byMonth.set(a.monthNum, tm);
    }
    tm.set(a.team, (tm.get(a.team) ?? 0) + a.effort);
  }

  const out: MonthlyTeamResult[] = [];
  for (let m = 1; m <= 12; m++) {
    const tm = byMonth.get(m);
    const month = `${year}-${String(m).padStart(2, "0")}`;
    const monthLabel = formatMonthShort(m);
    if (!tm || tm.size === 0) {
      out.push({
        month,
        monthNum: m,
        monthLabel,
        winner: null,
        winnerEffort: 0,
        runnerUpEffort: 0,
        margin: 0,
        totals: {},
      });
      continue;
    }

    const sorted = Array.from(tm.entries()).sort((a, b) => b[1] - a[1]);
    const totals: Record<string, number> = {};
    for (const [k, v] of sorted) totals[k] = v;

    const winnerEffort = sorted[0][1];
    const runnerUpEffort = sorted[1]?.[1] ?? 0;
    out.push({
      month,
      monthNum: m,
      monthLabel,
      winner: sorted[0][0],
      winnerEffort,
      runnerUpEffort,
      margin: winnerEffort - runnerUpEffort,
      totals,
    });
  }
  return out;
}

export interface AthleteStanding {
  rank: number;
  name: string;
  team: string;
  effort: number;
  distanceKm: number;
  timeMin: number;
  elevationM: number;
  sessions: number;
}

export function computeStandings(acts: Activity[]): AthleteStanding[] {
  const map = new Map<string, AthleteStanding>();
  for (const a of acts) {
    let entry = map.get(a.name);
    if (!entry) {
      entry = {
        rank: 0,
        name: a.name,
        team: a.team,
        effort: 0,
        distanceKm: 0,
        timeMin: 0,
        elevationM: 0,
        sessions: 0,
      };
      map.set(a.name, entry);
    }
    entry.effort += a.effort;
    entry.distanceKm += a.distanceKm;
    entry.timeMin += a.timeMin;
    entry.elevationM += a.elevationM;
    entry.sessions += 1;
  }

  return Array.from(map.values())
    .sort((a, b) => b.effort - a.effort || b.distanceKm - a.distanceKm)
    .map((entry, idx) => ({ ...entry, rank: idx + 1 }));
}

export interface TeamStanding {
  team: string;
  effort: number;
  distanceKm: number;
  timeMin: number;
  elevationM: number;
  sessions: number;
}

export function computeTeamStandings(acts: Activity[]): TeamStanding[] {
  const map = new Map<string, TeamStanding>();
  for (const a of acts) {
    let entry = map.get(a.team);
    if (!entry) {
      entry = {
        team: a.team,
        effort: 0,
        distanceKm: 0,
        timeMin: 0,
        elevationM: 0,
        sessions: 0,
      };
      map.set(a.team, entry);
    }
    entry.effort += a.effort;
    entry.distanceKm += a.distanceKm;
    entry.timeMin += a.timeMin;
    entry.elevationM += a.elevationM;
    entry.sessions += 1;
  }
  return Array.from(map.values()).sort((a, b) => b.effort - a.effort);
}

export interface TeamSportShare {
  sport: string;
  totalsByTeam: Record<string, { effort: number; pct: number }>;
  totalEffort: number;
}

export function computeTeamSportBreakdown(acts: Activity[]): TeamSportShare[] {
  const teams = Array.from(new Set(acts.map((a) => a.team))).sort();
  const teamTotals = new Map<string, number>();
  const sportMap = new Map<string, Map<string, number>>();

  for (const a of acts) {
    if (a.effort <= 0) continue;
    teamTotals.set(a.team, (teamTotals.get(a.team) ?? 0) + a.effort);
    let tm = sportMap.get(a.type);
    if (!tm) {
      tm = new Map();
      sportMap.set(a.type, tm);
    }
    tm.set(a.team, (tm.get(a.team) ?? 0) + a.effort);
  }

  const out: TeamSportShare[] = [];
  for (const [sport, tm] of sportMap.entries()) {
    const totalsByTeam: Record<string, { effort: number; pct: number }> = {};
    let totalEffort = 0;
    for (const team of teams) {
      const eff = tm.get(team) ?? 0;
      const denom = teamTotals.get(team) ?? 1;
      totalsByTeam[team] = { effort: eff, pct: (eff / denom) * 100 };
      totalEffort += eff;
    }
    out.push({ sport, totalsByTeam, totalEffort });
  }
  return out.sort((a, b) => b.totalEffort - a.totalEffort);
}

export interface RankHistoryData {
  months: string[];
  monthNums: number[];
  athletes: Array<{
    name: string;
    team: string;
    ranks: number[];
    cumEfforts: number[];
    finalRank: number;
  }>;
}

export function computeMonthlyRankHistory(yearActs: Activity[]): RankHistoryData {
  const monthNums = Array.from(new Set(yearActs.map((a) => a.monthNum))).sort((a, b) => a - b);
  const months = monthNums.map((m) => formatMonthShort(m));
  const athleteTeam = new Map<string, string>();
  const monthlyEff = new Map<string, Map<number, number>>();

  for (const a of yearActs) {
    athleteTeam.set(a.name, a.team);
    let mm = monthlyEff.get(a.name);
    if (!mm) {
      mm = new Map();
      monthlyEff.set(a.name, mm);
    }
    mm.set(a.monthNum, (mm.get(a.monthNum) ?? 0) + a.effort);
  }

  const names = Array.from(athleteTeam.keys()).sort();
  const cumMap = new Map<string, number>();
  for (const n of names) cumMap.set(n, 0);

  const seriesRanks = new Map<string, number[]>();
  const seriesEff = new Map<string, number[]>();
  for (const n of names) {
    seriesRanks.set(n, []);
    seriesEff.set(n, []);
  }

  for (const m of monthNums) {
    for (const n of names) {
      cumMap.set(n, (cumMap.get(n) ?? 0) + (monthlyEff.get(n)?.get(m) ?? 0));
    }
    const ordered = [...names].sort(
      (a, b) => (cumMap.get(b) ?? 0) - (cumMap.get(a) ?? 0) || a.localeCompare(b),
    );
    ordered.forEach((n, idx) => {
      seriesRanks.get(n)?.push(idx + 1);
      seriesEff.get(n)?.push(cumMap.get(n) ?? 0);
    });
  }

  const athletes = names
    .map((name) => {
      const ranks = seriesRanks.get(name) ?? [];
      return {
        name,
        team: athleteTeam.get(name) ?? "",
        ranks,
        cumEfforts: seriesEff.get(name) ?? [],
        finalRank: ranks[ranks.length - 1] ?? names.length,
      };
    })
    .sort((a, b) => a.finalRank - b.finalRank);

  return { months, monthNums, athletes };
}

export interface StreakInfo {
  currentDayStreak: number;
  longestDayStreak: number;
  currentWeekStreak: number;
  longestWeekStreak: number;
  activeDays: number;
  activeWeeks: number;
}

function getMondayKey(dateStr: string): string {
  const wd = getIsoWeekday(dateStr);
  return addDays(dateStr, -wd);
}

export function computeStreaks(dateStrs: string[], todayStr: string): StreakInfo {
  if (dateStrs.length === 0) {
    return {
      currentDayStreak: 0,
      longestDayStreak: 0,
      currentWeekStreak: 0,
      longestWeekStreak: 0,
      activeDays: 0,
      activeWeeks: 0,
    };
  }

  const uniqueDays = Array.from(new Set(dateStrs)).sort();
  let longestDay = 1;
  let run = 1;
  for (let i = 1; i < uniqueDays.length; i++) {
    if (daysBetween(uniqueDays[i - 1], uniqueDays[i]) === 1) {
      run++;
      if (run > longestDay) longestDay = run;
    } else {
      run = 1;
    }
  }

  const daySet = new Set(uniqueDays);
  let currentDay = 0;
  let cursor = daySet.has(todayStr) ? todayStr : daySet.has(addDays(todayStr, -1)) ? addDays(todayStr, -1) : "";
  while (cursor && daySet.has(cursor)) {
    currentDay++;
    cursor = addDays(cursor, -1);
  }

  const uniqueWeeks = Array.from(new Set(uniqueDays.map(getMondayKey))).sort();
  let longestWeek = 1;
  let wRun = 1;
  for (let i = 1; i < uniqueWeeks.length; i++) {
    if (daysBetween(uniqueWeeks[i - 1], uniqueWeeks[i]) === 7) {
      wRun++;
      if (wRun > longestWeek) longestWeek = wRun;
    } else {
      wRun = 1;
    }
  }

  const weekSet = new Set(uniqueWeeks);
  const thisMonday = getMondayKey(todayStr);
  const prevMonday = addDays(thisMonday, -7);
  let currentWeek = 0;
  let wCursor = weekSet.has(thisMonday) ? thisMonday : weekSet.has(prevMonday) ? prevMonday : "";
  while (wCursor && weekSet.has(wCursor)) {
    currentWeek++;
    wCursor = addDays(wCursor, -7);
  }

  return {
    currentDayStreak: currentDay,
    longestDayStreak: longestDay,
    currentWeekStreak: currentWeek,
    longestWeekStreak: longestWeek,
    activeDays: uniqueDays.length,
    activeWeeks: uniqueWeeks.length,
  };
}

export interface PersonalWrapped {
  year: number;
  name: string;
  team: string;
  rank: number;
  totalAthletes: number;
  effort: number;
  distanceKm: number;
  timeMin: number;
  elevationM: number;
  sessions: number;
  activeDays: number;
  activeWeeks: number;
  teamSharePct: number;
  monthlyEffort: Array<{ monthLabel: string; monthNum: number; effort: number }>;
  weeklyEffort: number[];
  signatureSport: { type: string; sharePct: number } | null;
  peakMonth: { monthLabel: string; effort: number } | null;
  favoriteDay: { day: string; sessions: number } | null;
  closestRival: { name: string; gap: number; isAhead: boolean } | null;
}

export function computePersonalWrapped(
  yearActs: Activity[],
  athlete: string,
  season: SeasonConfig,
): PersonalWrapped | null {
  const athleteActs = yearActs.filter((a) => a.name === athlete);
  if (athleteActs.length === 0) return null;

  const standings = computeStandings(yearActs);
  const row = standings.find((s) => s.name === athlete);
  if (!row) return null;

  const teamTotal = standings
    .filter((s) => s.team === row.team)
    .reduce((sum, s) => sum + s.effort, 0);

  const monthArr = new Array<number>(12).fill(0);
  const weekArr = new Array<number>(53).fill(0);
  const startMonday = getMondayKey(season.start);
  const sportEff = new Map<string, number>();
  const dayCounts = new Array<number>(7).fill(0);
  const uniqueDays = new Set<string>();
  const uniqueWeeks = new Set<string>();

  for (const a of athleteActs) {
    monthArr[a.monthNum - 1] += a.effort;
    const wkIdx = Math.floor(daysBetween(startMonday, getMondayKey(a.dateStr)) / 7);
    if (wkIdx >= 0 && wkIdx < weekArr.length) weekArr[wkIdx] += a.effort;
    if (a.effort > 0) sportEff.set(a.type, (sportEff.get(a.type) ?? 0) + a.effort);
    dayCounts[a.weekday] += 1;
    uniqueDays.add(a.dateStr);
    uniqueWeeks.add(getMondayKey(a.dateStr));
  }

  const monthlyEffort = monthArr.map((eff, i) => ({
    monthLabel: MONTH_SHORT[i],
    monthNum: i + 1,
    effort: eff,
  }));

  const positiveSports = Array.from(sportEff.entries()).sort((a, b) => b[1] - a[1]);
  const totalPosEff = positiveSports.reduce((s, [, v]) => s + v, 0);
  const signatureSport =
    positiveSports.length > 0 && totalPosEff > 0
      ? { type: positiveSports[0][0], sharePct: (positiveSports[0][1] / totalPosEff) * 100 }
      : null;

  let peakMonth: PersonalWrapped["peakMonth"] = null;
  for (const m of monthlyEffort) {
    if (m.effort > 0 && (!peakMonth || m.effort > peakMonth.effort)) {
      peakMonth = { monthLabel: m.monthLabel, effort: m.effort };
    }
  }

  let favIdx = 0;
  for (let i = 1; i < 7; i++) {
    if (dayCounts[i] > dayCounts[favIdx]) favIdx = i;
  }
  const favoriteDay = dayCounts[favIdx] > 0 ? { day: DAYS_OF_WEEK[favIdx], sessions: dayCounts[favIdx] } : null;

  let closestRival: PersonalWrapped["closestRival"] = null;
  if (standings.length > 1) {
    let bestGap = Infinity;
    let bestRival: AthleteStanding | null = null;
    for (const s of standings) {
      if (s.name === athlete) continue;
      const gap = Math.abs(row.effort - s.effort);
      if (gap < bestGap) {
        bestGap = gap;
        bestRival = s;
      }
    }
    if (bestRival) {
      closestRival = {
        name: bestRival.name,
        gap: row.effort - bestRival.effort,
        isAhead: row.effort >= bestRival.effort,
      };
    }
  }

  return {
    year: season.year,
    name: row.name,
    team: row.team,
    rank: row.rank,
    totalAthletes: standings.length,
    effort: row.effort,
    distanceKm: row.distanceKm,
    timeMin: row.timeMin,
    elevationM: row.elevationM,
    sessions: row.sessions,
    activeDays: uniqueDays.size,
    activeWeeks: uniqueWeeks.size,
    teamSharePct: teamTotal > 0 ? (row.effort / teamTotal) * 100 : 0,
    monthlyEffort,
    weeklyEffort: weekArr.map((v) => Number(v.toFixed(2))),
    signatureSport,
    peakMonth,
    favoriteDay,
    closestRival,
  };
}

export function formatPersonalShareSummary(w: PersonalWrapped): string {
  const sWord = w.sessions === 1 ? "session" : "sessions";
  const dWord = w.activeDays === 1 ? "active day" : "active days";
  const wWord = w.activeWeeks === 1 ? "week" : "weeks";
  const lines = [
    `${w.year} Sleep Comp Fitness Comp — ${w.name} (#${w.rank} of ${w.totalAthletes}, Team ${w.team})`,
    `Effort: ${w.effort.toFixed(1)} (${w.teamSharePct.toFixed(1)}% of team)`,
    `Distance: ${w.distanceKm.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`,
    `Time: ${formatDuration(w.timeMin)}`,
    `Elevation: ${Math.round(w.elevationM).toLocaleString("en-US")} m`,
  ];
  if (w.signatureSport) {
    lines.push(`Top sport: ${w.signatureSport.type} (${Math.round(w.signatureSport.sharePct)}%)`);
  }
  if (w.peakMonth) {
    lines.push(`Peak month: ${w.peakMonth.monthLabel} (${w.peakMonth.effort.toFixed(1)})`);
  }
  if (w.favoriteDay) {
    const fdWord = w.favoriteDay.sessions === 1 ? "session" : "sessions";
    lines.push(`Favorite day: ${w.favoriteDay.day} (${w.favoriteDay.sessions} ${fdWord})`);
  }
  if (w.closestRival) {
    const sign = w.closestRival.gap >= 0 ? "+" : "-";
    lines.push(`Closest rival: ${w.closestRival.name} (${sign}${Math.abs(w.closestRival.gap).toFixed(1)} effort)`);
  }
  lines.push(`${w.sessions} ${sWord}, ${w.activeDays} ${dWord}, ${w.activeWeeks}/52 ${wWord}!`);
  return lines.join("\n");
}

export interface H2HMonthRecord {
  month: string;
  monthLabel: string;
  a1Effort: number;
  a2Effort: number;
  winner: string;
}

export function computeH2HMonthlyRecord(
  scopeActs: Activity[],
  athlete1: string,
  athlete2: string,
): { months: H2HMonthRecord[]; wins1: number; wins2: number; ties: number } {
  const byMonth = new Map<string, { a1: number; a2: number }>();
  for (const a of scopeActs) {
    if (a.name !== athlete1 && a.name !== athlete2) continue;
    let entry = byMonth.get(a.month);
    if (!entry) {
      entry = { a1: 0, a2: 0 };
      byMonth.set(a.month, entry);
    }
    if (a.name === athlete1) entry.a1 += a.effort;
    if (a.name === athlete2) entry.a2 += a.effort;
  }

  let wins1 = 0;
  let wins2 = 0;
  let ties = 0;
  const months: H2HMonthRecord[] = [];

  for (const month of Array.from(byMonth.keys()).sort()) {
    const { a1, a2 } = byMonth.get(month)!;
    const monthNum = Number(month.split("-")[1]);
    let winner = "Tie";
    if (Math.abs(a1 - a2) < 0.05) {
      ties++;
    } else if (a1 > a2) {
      winner = athlete1;
      wins1++;
    } else {
      winner = athlete2;
      wins2++;
    }
    months.push({
      month,
      monthLabel: formatMonthShort(monthNum),
      a1Effort: a1,
      a2Effort: a2,
      winner,
    });
  }

  return { months, wins1, wins2, ties };
}

export interface CumulativeRaceData {
  dates: string[];
  series: Record<string, number[]>;
}

export function computeCumulativeRace(
  acts: Activity[],
  groupKey: "team" | "name",
  keys: string[],
  startDate: string,
  endDate: string,
): CumulativeRaceData {
  if (keys.length === 0 || startDate > endDate) return { dates: [], series: {} };

  const daily = new Map<string, Map<string, number>>();
  for (const k of keys) daily.set(k, new Map());

  for (const a of acts) {
    const k = a[groupKey];
    const m = daily.get(k);
    if (!m) continue;
    m.set(a.dateStr, (m.get(a.dateStr) ?? 0) + a.effort);
  }

  const dates: string[] = [];
  const series: Record<string, number[]> = {};
  const running: Record<string, number> = {};
  for (const k of keys) {
    series[k] = [];
    running[k] = 0;
  }

  const totalDays = Math.min(400, daysBetween(startDate, endDate));
  for (let i = 0; i <= totalDays; i++) {
    const d = addDays(startDate, i);
    dates.push(d);
    for (const k of keys) {
      running[k] += daily.get(k)?.get(d) ?? 0;
      series[k].push(Number(running[k].toFixed(2)));
    }
  }

  return { dates, series };
}

export interface WinProbResult {
  daysRemaining: number;
  probabilities: Array<{ team: string; pct: number; currentEffort: number }>;
  settled: boolean;
}

export function runMonteCarloWinProb(
  yearActs: Activity[],
  todayStr: string,
  season: SeasonConfig,
): WinProbResult {
  const standings = computeTeamStandings(yearActs);
  const daysRemaining = daysBetween(todayStr, season.end);

  if (standings.length === 0) {
    return { daysRemaining, probabilities: [], settled: true };
  }

  if (daysRemaining <= 0 || standings.length === 1) {
    return {
      daysRemaining: Math.max(0, daysRemaining),
      settled: true,
      probabilities: standings.map((s, idx) => ({
        team: s.team,
        pct: idx === 0 ? 100 : 0,
        currentEffort: s.effort,
      })),
    };
  }

  const teams = standings.map((s) => s.team);
  const startDate = yearActs.reduce((min, a) => (a.dateStr < min ? a.dateStr : min), todayStr);
  const lookbackDays = Math.max(1, Math.min(60, daysBetween(startDate, todayStr) + 1));
  const poolStart = addDays(todayStr, -(lookbackDays - 1));

  const pools: number[][] = teams.map(() => new Array<number>(lookbackDays).fill(0));
  for (const a of yearActs) {
    if (a.dateStr < poolStart || a.dateStr > todayStr) continue;
    const tIdx = teams.indexOf(a.team);
    const dIdx = daysBetween(poolStart, a.dateStr);
    if (tIdx >= 0 && dIdx >= 0 && dIdx < lookbackDays) {
      pools[tIdx][dIdx] += a.effort;
    }
  }

  const wins = new Array<number>(teams.length).fill(0);
  const baseTotals = standings.map((s) => s.effort);

  for (let sim = 0; sim < N_SIMULATIONS; sim++) {
    let bestIdx = 0;
    let bestScore = -1;
    for (let t = 0; t < teams.length; t++) {
      let score = baseTotals[t];
      const pool = pools[t];
      for (let d = 0; d < daysRemaining; d++) {
        score += pool[(Math.random() * lookbackDays) | 0];
      }
      if (score > bestScore) {
        bestScore = score;
        bestIdx = t;
      }
    }
    wins[bestIdx] += 1;
  }

  return {
    daysRemaining,
    settled: false,
    probabilities: standings.map((s, idx) => ({
      team: s.team,
      pct: (wins[idx] / N_SIMULATIONS) * 100,
      currentEffort: s.effort,
    })),
  };
}

export interface MonthlyWinnerRow {
  month: string;
  monthLabel: string;
  winner: string;
  team: string;
  effort: number;
}

export function getMonthlyWinnerHistory(
  acts: Activity[],
  mode: "team" | "athlete",
): MonthlyWinnerRow[] {
  const byMonth = new Map<string, Map<string, { effort: number; team: string }>>();
  for (const a of acts) {
    let mm = byMonth.get(a.month);
    if (!mm) {
      mm = new Map();
      byMonth.set(a.month, mm);
    }
    const key = mode === "team" ? a.team : a.name;
    const prev = mm.get(key);
    mm.set(key, { effort: (prev?.effort ?? 0) + a.effort, team: a.team });
  }

  const rows: MonthlyWinnerRow[] = [];
  for (const month of Array.from(byMonth.keys()).sort().reverse()) {
    const entries = Array.from(byMonth.get(month)!.entries()).sort((a, b) => b[1].effort - a[1].effort);
    if (entries.length === 0) continue;
    const [winner, data] = entries[0];
    const [y, m] = month.split("-").map(Number);
    rows.push({
      month,
      monthLabel: `${formatMonthShort(m)} ${y}`,
      winner,
      team: data.team,
      effort: data.effort,
    });
  }
  return rows;
}

/* -------------------------------------------------------------------------- */
/* Broadcast overhaul analytics                                               */
/* -------------------------------------------------------------------------- */

export interface TeamLeadSeries {
  dates: string[];
  teamIds: string[];
  teamCum: Record<string, number[]>;
  /** teamCum[teamA] - teamCum[teamB] (positive = teamA ahead, negative = teamB ahead) */
  diff: number[];
  peakLeadByTeam: Record<string, { dateStr: string; margin: number } | null>;
  /** Last date the cumulative lead switched to the eventual leader */
  crossoverDate: string | null;
}

export function computeTeamLeadSeries(yearActs: Activity[], season: SeasonConfig): TeamLeadSeries {
  const teamIds = season.teams.map((t) => t.id);
  const teamA = teamIds[0] ?? "";
  const teamB = teamIds[1] ?? "";
  const emptyCum: Record<string, number[]> = {};
  const emptyPeaks: Record<string, { dateStr: string; margin: number } | null> = {};
  for (const tid of teamIds) {
    emptyCum[tid] = [];
    emptyPeaks[tid] = null;
  }

  if (yearActs.length === 0) {
    return {
      dates: [],
      teamIds,
      teamCum: emptyCum,
      diff: [],
      peakLeadByTeam: emptyPeaks,
      crossoverDate: null,
    };
  }

  let start = yearActs[0].dateStr;
  let end = yearActs[0].dateStr;
  const dailyByTeam: Record<string, Map<string, number>> = {};
  for (const tid of teamIds) dailyByTeam[tid] = new Map<string, number>();

  for (const a of yearActs) {
    if (a.dateStr < start) start = a.dateStr;
    if (a.dateStr > end) end = a.dateStr;
    const dm = dailyByTeam[a.team];
    if (dm) dm.set(a.dateStr, (dm.get(a.dateStr) ?? 0) + a.effort);
  }

  const dates: string[] = [];
  const teamCum: Record<string, number[]> = emptyCum;
  const runningByTeam: Record<string, number> = {};
  for (const tid of teamIds) runningByTeam[tid] = 0;
  const diff: number[] = [];
  const peakLeadByTeam: Record<string, { dateStr: string; margin: number } | null> = emptyPeaks;

  const totalDays = Math.min(400, daysBetween(start, end));
  for (let i = 0; i <= totalDays; i++) {
    const d = addDays(start, i);
    dates.push(d);
    for (const tid of teamIds) {
      runningByTeam[tid] = (runningByTeam[tid] ?? 0) + (dailyByTeam[tid]?.get(d) ?? 0);
      teamCum[tid].push(Number(runningByTeam[tid].toFixed(2)));
    }
    const aRun = runningByTeam[teamA] ?? 0;
    const bRun = runningByTeam[teamB] ?? 0;
    const delta = aRun - bRun;
    diff.push(Number(delta.toFixed(2)));

    if (teamA && delta > 0 && (!peakLeadByTeam[teamA] || delta > peakLeadByTeam[teamA]!.margin)) {
      peakLeadByTeam[teamA] = { dateStr: d, margin: delta };
    }
    if (teamB && delta < 0 && (!peakLeadByTeam[teamB] || Math.abs(delta) > peakLeadByTeam[teamB]!.margin)) {
      peakLeadByTeam[teamB] = { dateStr: d, margin: Math.abs(delta) };
    }
  }

  const finalDiff = diff[diff.length - 1] ?? 0;
  let crossoverDate: string | null = null;
  if (Math.abs(finalDiff) > 0.05) {
    const finalSign = finalDiff > 0 ? 1 : -1;
    for (let i = diff.length - 1; i >= 1; i--) {
      if (diff[i] * finalSign >= 0 && diff[i - 1] * finalSign < 0) {
        crossoverDate = dates[i];
        break;
      }
    }
  }

  return { dates, teamIds, teamCum, diff, peakLeadByTeam, crossoverDate };
}

export interface AthleteSparkRow extends AthleteStanding {
  sparkline: number[];
}

export interface StandingsSnapshot {
  teamStandings: TeamStanding[];
  athleteStandings: AthleteSparkRow[];
  monthWins: Record<string, number>;
  totals: { distanceKm: number; timeMin: number; elevationM: number; sessions: number };
}

export function computeStandingsUpToMonth(
  yearActs: Activity[],
  maxMonthNum: number,
  year: number,
): StandingsSnapshot {
  const scoped = yearActs.filter((a) => a.monthNum <= maxMonthNum);
  const teamStandings = computeTeamStandings(scoped);
  const baseAthletes = computeStandings(scoped);

  const byAthleteMonth = new Map<string, number[]>();
  let distanceKm = 0;
  let timeMin = 0;
  let elevationM = 0;

  for (const a of scoped) {
    distanceKm += a.distanceKm;
    timeMin += a.timeMin;
    elevationM += a.elevationM;
    let arr = byAthleteMonth.get(a.name);
    if (!arr) {
      arr = new Array<number>(12).fill(0);
      byAthleteMonth.set(a.name, arr);
    }
    arr[a.monthNum - 1] += a.effort;
  }

  const athleteStandings: AthleteSparkRow[] = baseAthletes.map((row) => ({
    ...row,
    sparkline: (byAthleteMonth.get(row.name) ?? new Array<number>(12).fill(0)).slice(0, maxMonthNum),
  }));

  const monthResults = computeMonthlyTeamResults(scoped, year);
  const monthWins: Record<string, number> = {};
  for (const m of monthResults) {
    if (m.monthNum <= maxMonthNum && m.winner) {
      monthWins[m.winner] = (monthWins[m.winner] ?? 0) + 1;
    }
  }

  return {
    teamStandings,
    athleteStandings,
    monthWins,
    totals: { distanceKm, timeMin, elevationM, sessions: scoped.length },
  };
}

export interface SeasonRecords {
  biggestSession: Activity | null;
  longestNonRun: Activity | null;
  biggestClimb: Activity | null;
  mostSessions: AthleteStanding | null;
  longestDayStreak: { name: string; team: string; days: number } | null;
  closestRivalry: { a1: AthleteStanding; a2: AthleteStanding; gap: number } | null;
}

export function computeSeasonRecords(yearActs: Activity[]): SeasonRecords {
  if (yearActs.length === 0) {
    return {
      biggestSession: null,
      longestNonRun: null,
      biggestClimb: null,
      mostSessions: null,
      longestDayStreak: null,
      closestRivalry: null,
    };
  }

  let biggestSession: Activity = yearActs[0];
  let longestNonRun: Activity | null = null;
  let biggestClimb: Activity | null = null;
  const datesByAthlete = new Map<string, { team: string; dates: string[] }>();

  for (const a of yearActs) {
    if (a.effort > biggestSession.effort) biggestSession = a;
    if (a.type !== "Run" && a.distanceKm > 0) {
      if (!longestNonRun || a.distanceKm > longestNonRun.distanceKm) longestNonRun = a;
    }
    if (a.elevationM > 0 && (!biggestClimb || a.elevationM > biggestClimb.elevationM)) {
      biggestClimb = a;
    }
    let entry = datesByAthlete.get(a.name);
    if (!entry) {
      entry = { team: a.team, dates: [] };
      datesByAthlete.set(a.name, entry);
    }
    entry.dates.push(a.dateStr);
  }

  const standings = computeStandings(yearActs);
  let mostSessions: AthleteStanding | null = standings[0] ?? null;
  for (const s of standings) {
    if (mostSessions && s.sessions > mostSessions.sessions) mostSessions = s;
  }

  let longestDayStreak: SeasonRecords["longestDayStreak"] = null;
  const latestDate = yearActs.reduce((m, a) => (a.dateStr > m ? a.dateStr : m), yearActs[0].dateStr);
  for (const [name, info] of datesByAthlete.entries()) {
    const st = computeStreaks(info.dates, latestDate);
    if (!longestDayStreak || st.longestDayStreak > longestDayStreak.days) {
      longestDayStreak = { name, team: info.team, days: st.longestDayStreak };
    }
  }

  // Meaningful closest rivalry among active competitors (at least 10 sessions)
  const qualified = standings.filter((s) => s.sessions >= 10);
  let closestRivalry: SeasonRecords["closestRivalry"] = null;
  for (let i = 0; i < qualified.length; i++) {
    for (let j = i + 1; j < qualified.length; j++) {
      const gap = Math.abs(qualified[i].effort - qualified[j].effort);
      if (!closestRivalry || gap < closestRivalry.gap) {
        closestRivalry = { a1: qualified[i], a2: qualified[j], gap };
      }
    }
  }

  return {
    biggestSession,
    longestNonRun,
    biggestClimb,
    mostSessions,
    longestDayStreak,
    closestRivalry,
  };
}

export interface MonthDetail {
  monthNum: number;
  monthLabel: string;
  teamTotals: Array<{ team: string; effort: number }>;
  winner: string | null;
  margin: number;
  topAthletes: AthleteStanding[];
  totalSessions: number;
  totalKm: number;
}

export function computeMonthDetail(yearActs: Activity[], monthNum: number): MonthDetail {
  const acts = yearActs.filter((a) => a.monthNum === monthNum);
  const teamStandings = computeTeamStandings(acts);
  const athletes = computeStandings(acts);
  const teamTotals = teamStandings.map((t) => ({ team: t.team, effort: t.effort }));
  const winner = teamTotals[0]?.team ?? null;
  const margin = teamTotals.length >= 2 ? teamTotals[0].effort - teamTotals[1].effort : 0;
  const totalKm = acts.reduce((s, a) => s + a.distanceKm, 0);

  return {
    monthNum,
    monthLabel: formatMonthShort(monthNum),
    teamTotals,
    winner,
    margin,
    topAthletes: athletes.slice(0, 3),
    totalSessions: acts.length,
    totalKm,
  };
}

export interface WeekdayStat {
  day: string;
  shortDay: string;
  effort: number;
  sessions: number;
}

export function computeWeekdayDistribution(acts: Activity[]): WeekdayStat[] {
  const short = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const stats = DAYS_OF_WEEK.map((day, idx) => ({
    day,
    shortDay: short[idx],
    effort: 0,
    sessions: 0,
  }));
  for (const a of acts) {
    if (a.weekday >= 0 && a.weekday < 7) {
      stats[a.weekday].effort += a.effort;
      stats[a.weekday].sessions += 1;
    }
  }
  return stats;
}

export interface H2HSportComparison {
  sport: string;
  a1Effort: number;
  a2Effort: number;
}

export function computeH2HSportComparison(
  acts: Activity[],
  athlete1: string,
  athlete2: string,
): H2HSportComparison[] {
  const map = new Map<string, { a1: number; a2: number }>();
  for (const a of acts) {
    if (a.effort <= 0) continue;
    if (a.name !== athlete1 && a.name !== athlete2) continue;
    const entry = map.get(a.type) ?? { a1: 0, a2: 0 };
    if (a.name === athlete1) entry.a1 += a.effort;
    else entry.a2 += a.effort;
    map.set(a.type, entry);
  }
  return Array.from(map.entries())
    .map(([sport, v]) => ({ sport, a1Effort: v.a1, a2Effort: v.a2 }))
    .sort((a, b) => b.a1Effort + b.a2Effort - (a.a1Effort + a.a2Effort));
}

export interface AthleteDossier {
  standing: AthleteStanding;
  totalAthletes: number;
  teamSharePct: number;
  streaks: StreakInfo;
  monthlyEffort: Array<{ monthLabel: string; effort: number }>;
  sports: Array<{ type: string; effort: number; dist: number; sessions: number }>;
  bestEffort: Activity;
  longestSession: Activity;
  mostElevation: Activity;
  recent: Activity[];
  closestRivalName: string | null;
}

export function computeAthleteDossier(
  yearActs: Activity[],
  athlete: string,
  todayStr: string,
  season: SeasonConfig,
): AthleteDossier | null {
  const standings = computeStandings(yearActs);
  const standing = standings.find((s) => s.name === athlete);
  const acts = yearActs.filter((a) => a.name === athlete);
  if (!standing || acts.length === 0) return null;

  const teamTotal = standings
    .filter((s) => s.team === standing.team)
    .reduce((sum, s) => sum + s.effort, 0);

  const monthArr = new Array<number>(12).fill(0);
  const sportMap = new Map<string, { effort: number; dist: number; sessions: number }>();
  let bestEffort = acts[0];
  let longestSession = acts[0];
  let mostElevation = acts[0];

  for (const a of acts) {
    monthArr[a.monthNum - 1] += a.effort;
    const sp = sportMap.get(a.type) ?? { effort: 0, dist: 0, sessions: 0 };
    sp.effort += a.effort;
    sp.dist += a.distanceKm;
    sp.sessions += 1;
    sportMap.set(a.type, sp);

    if (a.effort > bestEffort.effort) bestEffort = a;
    if (a.distanceKm > longestSession.distanceKm) longestSession = a;
    if (a.elevationM > mostElevation.elevationM) mostElevation = a;
  }

  let closestRivalName: string | null = null;
  let minGap = Infinity;
  for (const s of standings) {
    if (s.name === athlete) continue;
    const g = Math.abs(s.effort - standing.effort);
    if (g < minGap) {
      minGap = g;
      closestRivalName = s.name;
    }
  }

  const recent = [...acts]
    .sort((a, b) => b.dateStr.localeCompare(a.dateStr))
    .slice(0, 6);

  const streakRef = todayStr < season.end ? todayStr : season.end;

  return {
    standing,
    totalAthletes: standings.length,
    teamSharePct: teamTotal > 0 ? (standing.effort / teamTotal) * 100 : 0,
    streaks: computeStreaks(
      acts.map((a) => a.dateStr),
      streakRef,
    ),
    monthlyEffort: monthArr.map((effort, i) => ({ monthLabel: MONTH_SHORT[i], effort })),
    sports: Array.from(sportMap.entries())
      .map(([type, d]) => ({ type, ...d }))
      .sort((a, b) => b.effort - a.effort || b.sessions - a.sessions),
    bestEffort,
    longestSession,
    mostElevation,
    recent,
    closestRivalName,
  };
}

/**
 * Split a diverging numeric series into positive (>= 0) and negative (<= 0)
 * coordinate arrays with exact linear zero-crossing points inserted so both
 * area fills and line strokes meet cleanly at y = 0 with zero gap.
 */
export function splitDivergingSeries(values: number[]): {
  pos: Array<[number, number | null]>;
  neg: Array<[number, number | null]>;
} {
  const pos: Array<[number, number | null]> = [];
  const neg: Array<[number, number | null]> = [];

  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (i > 0) {
      const prev = values[i - 1];
      if ((prev < 0 && v > 0) || (prev > 0 && v < 0)) {
        const t = -prev / (v - prev);
        const crossX = Number((i - 1 + t).toFixed(4));
        pos.push([crossX, 0]);
        neg.push([crossX, 0]);
      }
    }
    pos.push([i, v >= 0 ? v : null]);
    neg.push([i, v <= 0 ? v : null]);
  }

  return { pos, neg };
}

/* -------------------------------------------------------------------------- */
/* 60fps Daily Replay Index & extended visualizations                         */
/* -------------------------------------------------------------------------- */

export interface DailyReplayAthlete {
  name: string;
  team: string;
  effort: number;
  distanceKm: number;
  elevationM: number;
  sessions: number;
  rank: number;
}

export interface DailyReplayFrame {
  dateStr: string;
  monthNum: number;
  teamEffort: Record<string, number>;
  diff: number;
  distanceKm: number;
  timeMin: number;
  elevationM: number;
  sessions: number;
  monthWinsByTeam: Record<string, number>;
  topMover: { name: string; team: string; effort: number; type: string } | null;
  athletes: DailyReplayAthlete[];
}

export interface DailyReplayRosterEntry {
  name: string;
  team: string;
  monthlySpark: number[];
}

export interface DailyReplayIndex {
  dates: string[];
  teamIds: string[];
  frames: DailyReplayFrame[];
  roster: DailyReplayRosterEntry[];
  monthEndIndices: Array<{ monthNum: number; label: string; dayIdx: number }>;
  monthStartIndices: Array<{ monthNum: number; label: string; dayIdx: number }>;
  peakLeadByTeam: Record<string, { dateStr: string; margin: number; dayIdx: number } | null>;
  crossoverIdx: number | null;
  teamCum: Record<string, number[]>;
  diffSeries: number[];
}

export function computeDailyReplayIndex(yearActs: Activity[], season: SeasonConfig): DailyReplayIndex {
  const teamIds = season.teams.map((t) => t.id);
  const teamA = teamIds[0] ?? "";
  const teamB = teamIds[1] ?? "";
  const emptyCum: Record<string, number[]> = {};
  const emptyPeaks: Record<string, { dateStr: string; margin: number; dayIdx: number } | null> = {};
  for (const tid of teamIds) {
    emptyCum[tid] = [];
    emptyPeaks[tid] = null;
  }

  if (yearActs.length === 0) {
    return {
      dates: [],
      teamIds,
      frames: [],
      roster: [],
      monthEndIndices: [],
      monthStartIndices: [],
      peakLeadByTeam: emptyPeaks,
      crossoverIdx: null,
      teamCum: emptyCum,
      diffSeries: [],
    };
  }

  const start = season.start;
  const maxActDate = yearActs.reduce((m, a) => (a.dateStr > m ? a.dateStr : m), start);
  const end = maxActDate < season.end ? maxActDate : season.end;

  const finalStandings = computeStandings(yearActs);
  const monthlySparkByAthlete = new Map<string, number[]>();
  const actsByDate = new Map<string, Activity[]>();

  for (const s of finalStandings) {
    monthlySparkByAthlete.set(s.name, new Array<number>(12).fill(0));
  }
  for (const a of yearActs) {
    const arr = monthlySparkByAthlete.get(a.name);
    if (arr && a.monthNum >= 1 && a.monthNum <= 12) arr[a.monthNum - 1] += a.effort;
    let bucket = actsByDate.get(a.dateStr);
    if (!bucket) {
      bucket = [];
      actsByDate.set(a.dateStr, bucket);
    }
    bucket.push(a);
  }

  const roster: DailyReplayRosterEntry[] = finalStandings.map((s) => ({
    name: s.name,
    team: s.team,
    monthlySpark: (monthlySparkByAthlete.get(s.name) ?? new Array<number>(12).fill(0)).map((v) =>
      Number(v.toFixed(2)),
    ),
  }));

  const runningByAthlete = new Map<
    string,
    { name: string; team: string; effort: number; distanceKm: number; elevationM: number; sessions: number }
  >();
  for (const r of roster) {
    runningByAthlete.set(r.name, {
      name: r.name,
      team: r.team,
      effort: 0,
      distanceKm: 0,
      elevationM: 0,
      sessions: 0,
    });
  }

  const monthTeamTotals = new Map<number, Record<string, number>>();
  const dates: string[] = [];
  const frames: DailyReplayFrame[] = [];
  const teamCum: Record<string, number[]> = emptyCum;
  const runningByTeam: Record<string, number> = {};
  for (const tid of teamIds) runningByTeam[tid] = 0;
  const diffSeries: number[] = [];
  const monthStartIndices: Array<{ monthNum: number; label: string; dayIdx: number }> = [];
  const monthEndMap = new Map<number, number>();

  let distRun = 0;
  let timeRun = 0;
  let elevRun = 0;
  let sessRun = 0;
  const peakLeadByTeam: Record<string, { dateStr: string; margin: number; dayIdx: number } | null> =
    emptyPeaks;

  const totalDays = Math.min(400, Math.max(0, daysBetween(start, end)));
  for (let i = 0; i <= totalDays; i++) {
    const d = addDays(start, i);
    const monthNum = Number(d.slice(5, 7));
    const dayOfMonth = Number(d.slice(8, 10));

    if (dayOfMonth === 1 || i === 0) {
      if (!monthStartIndices.some((m) => m.monthNum === monthNum)) {
        monthStartIndices.push({ monthNum, label: formatMonthShort(monthNum), dayIdx: i });
      }
    }
    monthEndMap.set(monthNum, i);

    const dayActs = actsByDate.get(d);
    let topMover: DailyReplayFrame["topMover"] = null;

    if (dayActs && dayActs.length > 0) {
      const mTot = monthTeamTotals.get(monthNum) ?? {};
      const dailyEffByAthlete = new Map<string, { effort: number; team: string; type: string }>();

      for (const a of dayActs) {
        if (teamIds.includes(a.team)) {
          runningByTeam[a.team] = (runningByTeam[a.team] ?? 0) + a.effort;
          mTot[a.team] = (mTot[a.team] ?? 0) + a.effort;
        }
        distRun += a.distanceKm;
        timeRun += a.timeMin;
        elevRun += a.elevationM;
        sessRun += 1;

        const ath = runningByAthlete.get(a.name);
        if (ath) {
          ath.effort += a.effort;
          ath.distanceKm += a.distanceKm;
          ath.elevationM += a.elevationM;
          ath.sessions += 1;
        }

        const prev = dailyEffByAthlete.get(a.name);
        dailyEffByAthlete.set(a.name, {
          effort: (prev?.effort ?? 0) + a.effort,
          team: a.team,
          type: prev ? prev.type : a.type,
        });
      }

      monthTeamTotals.set(monthNum, mTot);

      for (const [name, info] of dailyEffByAthlete.entries()) {
        if (!topMover || info.effort > topMover.effort) {
          topMover = { name, team: info.team, effort: Number(info.effort.toFixed(1)), type: info.type };
        }
      }
    }

    const monthWinsByTeam: Record<string, number> = {};
    for (const tid of teamIds) monthWinsByTeam[tid] = 0;
    for (const [m, tot] of monthTeamTotals.entries()) {
      if (m > monthNum) continue;
      let bestTeam: string | null = null;
      let bestVal = 0;
      let tied = false;
      for (const tid of teamIds) {
        const val = tot[tid] ?? 0;
        if (val > bestVal) {
          bestVal = val;
          bestTeam = tid;
          tied = false;
        } else if (val === bestVal && val > 0) {
          tied = true;
        }
      }
      if (bestTeam && bestVal > 0 && !tied) {
        monthWinsByTeam[bestTeam] = (monthWinsByTeam[bestTeam] ?? 0) + 1;
      }
    }

    const athletes: DailyReplayAthlete[] = Array.from(runningByAthlete.values())
      .map((a) => ({
        name: a.name,
        team: a.team,
        effort: Number(a.effort.toFixed(2)),
        distanceKm: Number(a.distanceKm.toFixed(2)),
        elevationM: a.elevationM,
        sessions: a.sessions,
        rank: 0,
      }))
      .sort((a, b) => b.effort - a.effort || b.distanceKm - a.distanceKm || a.name.localeCompare(b.name))
      .map((a, idx) => ({ ...a, rank: idx + 1 }));

    const teamEffort: Record<string, number> = {};
    for (const tid of teamIds) {
      const val = Number((runningByTeam[tid] ?? 0).toFixed(2));
      teamEffort[tid] = val;
      teamCum[tid].push(val);
    }

    const delta = Number(((teamEffort[teamA] ?? 0) - (teamEffort[teamB] ?? 0)).toFixed(2));
    dates.push(d);
    diffSeries.push(delta);

    if (teamA && delta > 0 && (!peakLeadByTeam[teamA] || delta > peakLeadByTeam[teamA]!.margin)) {
      peakLeadByTeam[teamA] = { dateStr: d, margin: delta, dayIdx: i };
    }
    if (teamB && delta < 0 && (!peakLeadByTeam[teamB] || Math.abs(delta) > peakLeadByTeam[teamB]!.margin)) {
      peakLeadByTeam[teamB] = { dateStr: d, margin: Math.abs(delta), dayIdx: i };
    }

    frames.push({
      dateStr: d,
      monthNum,
      teamEffort,
      diff: delta,
      distanceKm: distRun,
      timeMin: timeRun,
      elevationM: elevRun,
      sessions: sessRun,
      monthWinsByTeam,
      topMover,
      athletes,
    });
  }

  const finalDiff = diffSeries[diffSeries.length - 1] ?? 0;
  let crossoverIdx: number | null = null;
  if (Math.abs(finalDiff) > 0.05) {
    const finalSign = finalDiff > 0 ? 1 : -1;
    for (let i = diffSeries.length - 1; i >= 1; i--) {
      if (diffSeries[i] * finalSign >= 0 && diffSeries[i - 1] * finalSign < 0) {
        crossoverIdx = i;
        break;
      }
    }
  }

  const monthEndIndices = Array.from(monthEndMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([monthNum, dayIdx]) => ({ monthNum, label: formatMonthShort(monthNum), dayIdx }));

  return {
    dates,
    teamIds,
    frames,
    roster,
    monthEndIndices,
    monthStartIndices,
    peakLeadByTeam,
    crossoverIdx,
    teamCum,
    diffSeries,
  };
}

export function computeMilestoneCrossingDates(
  yearActs: Activity[],
  landmarks: DistanceLandmark[],
): Record<string, string> {
  const out: Record<string, string> = {};
  if (yearActs.length === 0) return out;

  const sorted = [...yearActs].sort((a, b) => a.dateStr.localeCompare(b.dateStr));
  out.Auckland = sorted[0].dateStr;

  const orderedLandmarks = [...landmarks].sort((a, b) => a.km - b.km);
  let cumKm = 0;
  let lmIdx = 0;

  for (const act of sorted) {
    cumKm += act.distanceKm;
    while (lmIdx < orderedLandmarks.length && cumKm >= orderedLandmarks[lmIdx].km) {
      const lm = orderedLandmarks[lmIdx];
      if (!out[lm.name]) out[lm.name] = act.dateStr;
      lmIdx++;
    }
    if (lmIdx >= orderedLandmarks.length) break;
  }

  return out;
}

export interface WeeklyTeamDayStat {
  day: string;
  shortDay: string;
  effortByTeam: Record<string, number>;
  sessionsByTeam: Record<string, number>;
  totalEffort: number;
  totalSessions: number;
}

export interface WeeklyTeamBreakdown {
  days: WeeklyTeamDayStat[];
  peakDay: WeeklyTeamDayStat;
  weekendEffortPct: number;
  weekendLeader: { team: string; margin: number };
}

export function computeWeeklyTeamBreakdown(
  acts: Activity[],
  season: SeasonConfig,
): WeeklyTeamBreakdown {
  const short = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const teamIds = season.teams.map((t) => t.id);

  const days: WeeklyTeamDayStat[] = DAYS_OF_WEEK.map((day, idx) => {
    const effortByTeam: Record<string, number> = {};
    const sessionsByTeam: Record<string, number> = {};
    for (const tid of teamIds) {
      effortByTeam[tid] = 0;
      sessionsByTeam[tid] = 0;
    }
    return {
      day,
      shortDay: short[idx],
      effortByTeam,
      sessionsByTeam,
      totalEffort: 0,
      totalSessions: 0,
    };
  });

  for (const a of acts) {
    if (a.weekday < 0 || a.weekday >= 7) continue;
    const d = days[a.weekday];
    d.totalEffort += a.effort;
    d.totalSessions += 1;
    if (teamIds.includes(a.team)) {
      d.effortByTeam[a.team] = (d.effortByTeam[a.team] ?? 0) + a.effort;
      d.sessionsByTeam[a.team] = (d.sessionsByTeam[a.team] ?? 0) + 1;
    }
  }

  let peakDay = days[0];
  let totalEff = 0;
  const wkndByTeam: Record<string, number> = {};
  for (const tid of teamIds) wkndByTeam[tid] = 0;

  for (let i = 0; i < days.length; i++) {
    const d = days[i];
    if (d.totalEffort > peakDay.totalEffort) peakDay = d;
    totalEff += d.totalEffort;
    if (i >= 5) {
      for (const tid of teamIds) {
        wkndByTeam[tid] = (wkndByTeam[tid] ?? 0) + (d.effortByTeam[tid] ?? 0);
      }
    }
  }

  const wkndRanked = teamIds
    .map((tid) => ({ team: tid, effort: wkndByTeam[tid] ?? 0 }))
    .sort((a, b) => b.effort - a.effort);
  const wkndTotal = wkndRanked.reduce((sum, r) => sum + r.effort, 0);
  const weekendEffortPct = totalEff > 0 ? (wkndTotal / totalEff) * 100 : 0;
  const weekendLeader =
    wkndRanked.length >= 2
      ? { team: wkndRanked[0].team, margin: wkndRanked[0].effort - wkndRanked[1].effort }
      : { team: wkndRanked[0]?.team ?? "", margin: wkndRanked[0]?.effort ?? 0 };

  return { days, peakDay, weekendEffortPct, weekendLeader };
}

export interface MatchupLeadStats {
  peakA1Lead: { margin: number; dateStr: string } | null;
  peakA2Lead: { margin: number; dateStr: string } | null;
  leadChanges: number;
}

export function computeMatchupLeadStats(
  dates: string[],
  s1: number[],
  s2: number[],
): MatchupLeadStats {
  let peakA1Lead: MatchupLeadStats["peakA1Lead"] = null;
  let peakA2Lead: MatchupLeadStats["peakA2Lead"] = null;
  let leadChanges = 0;
  let prevSign = 0;

  for (let i = 0; i < dates.length; i++) {
    const delta = (s1[i] ?? 0) - (s2[i] ?? 0);
    if (delta > 0.05 && (!peakA1Lead || delta > peakA1Lead.margin)) {
      peakA1Lead = { margin: delta, dateStr: dates[i] };
    } else if (delta < -0.05 && (!peakA2Lead || Math.abs(delta) > peakA2Lead.margin)) {
      peakA2Lead = { margin: Math.abs(delta), dateStr: dates[i] };
    }

    const sign = delta > 0.05 ? 1 : delta < -0.05 ? -1 : 0;
    if (sign !== 0) {
      if (prevSign !== 0 && sign !== prevSign) leadChanges++;
      prevSign = sign;
    }
  }

  return { peakA1Lead, peakA2Lead, leadChanges };
}

export interface RosterMember {
  name: string;
  team: string;
  rank: number;
  effort: number;
  sessions: number;
}

export function computeRosterByTeam(
  yearActs: Activity[],
  season: SeasonConfig,
): Array<{ team: string; members: RosterMember[] }> {
  const teamIds = season.teams.map((t) => t.id);
  const groups = new Map<string, RosterMember[]>();

  if (yearActs.length === 0) {
    return season.teams.map((t) => ({
      team: t.id,
      members: [...t.members]
        .sort((a, b) => a.localeCompare(b))
        .map((name) => ({ name, team: t.id, rank: 0, effort: 0, sessions: 0 })),
    }));
  }

  const standings = computeStandings(yearActs);
  const seenNames = new Set<string>();
  for (const s of standings) {
    seenNames.add(s.name);
    const list = groups.get(s.team) ?? [];
    list.push({
      name: s.name,
      team: s.team,
      rank: s.rank,
      effort: s.effort,
      sessions: s.sessions,
    });
    groups.set(s.team, list);
  }

  for (const t of season.teams) {
    for (const memberName of t.members) {
      if (seenNames.has(memberName)) continue;
      seenNames.add(memberName);
      const list = groups.get(t.id) ?? [];
      list.push({
        name: memberName,
        team: t.id,
        rank: 0,
        effort: 0,
        sessions: 0,
      });
      groups.set(t.id, list);
    }
  }

  const teamOrder = (team: string) => {
    const idx = teamIds.indexOf(team);
    return idx >= 0 ? idx : teamIds.length;
  };

  return Array.from(groups.entries())
    .sort(([a], [b]) => teamOrder(a) - teamOrder(b) || a.localeCompare(b))
    .map(([team, members]) => ({
      team,
      members: members.sort((a, b) => a.name.localeCompare(b.name)),
    }));
}

export function findNearestOppositeTeamRival(
  yearActs: Activity[],
  athlete: string,
): string | null {
  const standings = computeStandings(yearActs);
  if (standings.length < 2) return null;
  const meRow = standings.find((s) => s.name === athlete);
  if (!meRow) return null;

  const opposite = standings.filter((s) => s.name !== athlete && s.team !== meRow.team);
  const pool = opposite.length > 0 ? opposite : standings.filter((s) => s.name !== athlete);
  if (pool.length === 0) return null;

  let best = pool[0];
  let bestGap = Math.abs(pool[0].effort - meRow.effort);
  for (let i = 1; i < pool.length; i++) {
    const gap = Math.abs(pool[i].effort - meRow.effort);
    if (gap < bestGap) {
      best = pool[i];
      bestGap = gap;
    }
  }
  return best.name;
}

export interface HomeWindowStats {
  effort: number;
  distanceKm: number;
  sessions: number;
  timeMin: number;
  prevEffort: number;
  effortDeltaPct: number | null;
}

export interface HomeWeeklyPoint {
  weekStart: string;
  label: string;
  effort: number;
}

export interface HomePersonalSummary {
  standing: AthleteStanding;
  totalAthletes: number;
  teamSharePct: number;
  streaks: StreakInfo;
  lastActiveDateStr: string;
  teamScoreboard: {
    teamTotals: Array<{ team: string; effort: number }>;
    leadTeam: string;
    leadDiff: number;
    myTeamEffort: number;
    oppTeamEffort: number;
    oppTeamName: string;
    latestMonthLabel: string;
    latestMonthByTeam: Record<string, number>;
  };
  window7d: HomeWindowStats;
  window30d: HomeWindowStats;
  weeklyTrend: HomeWeeklyPoint[];
  avgWeeklyEffort: number;
  neighbourhood: AthleteStanding[];
  ahead: { name: string; rank: number; gap: number } | null;
  leadOverSecond: { name: string; gap: number } | null;
  recentActivities: Activity[];
}

export function computeHomePersonalSummary(
  yearActs: Activity[],
  athlete: string,
  todayStr: string,
  season: SeasonConfig,
): HomePersonalSummary | null {
  const standings = computeStandings(yearActs);
  const standing = standings.find((s) => s.name === athlete);
  if (!standing) return null;

  const myActs = yearActs.filter((a) => a.name === athlete);
  if (myActs.length === 0) return null;

  const teamIds = season.teams.map((t) => t.id);
  const teamTotal = standings
    .filter((s) => s.team === standing.team)
    .reduce((sum, s) => sum + s.effort, 0);

  const mySorted = [...myActs].sort(
    (a, b) => b.dateStr.localeCompare(a.dateStr) || b.effort - a.effort,
  );
  const lastActiveDateStr = mySorted[0].dateStr;
  const endRef = todayStr < season.end ? todayStr : season.end;
  const streaks = computeStreaks(
    myActs.map((a) => a.dateStr),
    endRef,
  );

  // Team scoreboard (season + latest active month)
  const totalsByTeam: Record<string, number> = {};
  for (const tid of teamIds) totalsByTeam[tid] = 0;
  let latestMonthNum = 0;
  const monthTeamMap = new Map<number, Record<string, number>>();

  for (const a of yearActs) {
    if (teamIds.includes(a.team)) {
      totalsByTeam[a.team] = (totalsByTeam[a.team] ?? 0) + a.effort;
    }
    if (a.monthNum > latestMonthNum) latestMonthNum = a.monthNum;
    const entry = monthTeamMap.get(a.monthNum) ?? {};
    if (teamIds.includes(a.team)) {
      entry[a.team] = (entry[a.team] ?? 0) + a.effort;
    }
    monthTeamMap.set(a.monthNum, entry);
  }

  const teamTotals = teamIds.map((team) => ({ team, effort: totalsByTeam[team] ?? 0 }));
  const rankedTeams = [...teamTotals].sort((a, b) => b.effort - a.effort);
  const leadTeam = rankedTeams[0]?.team ?? "";
  const leadDiff = rankedTeams.length >= 2 ? rankedTeams[0].effort - rankedTeams[1].effort : 0;
  const oppEntry = teamTotals.find((t) => t.team !== standing.team);
  const oppTeamName = oppEntry?.team ?? "";
  const myTeamEffort = totalsByTeam[standing.team] ?? 0;
  const oppTeamEffort = oppEntry?.effort ?? 0;
  const latestMonthByTeam = monthTeamMap.get(latestMonthNum) ?? {};

  const computeWindow = (days: number): HomeWindowStats => {
    const start = addDays(endRef, -(days - 1));
    const prevEnd = addDays(start, -1);
    const prevStart = addDays(prevEnd, -(days - 1));

    let effort = 0;
    let distanceKm = 0;
    let sessions = 0;
    let timeMin = 0;
    let prevEffort = 0;

    for (const a of myActs) {
      if (a.dateStr >= start && a.dateStr <= endRef) {
        effort += a.effort;
        distanceKm += a.distanceKm;
        sessions += 1;
        timeMin += a.timeMin;
      } else if (a.dateStr >= prevStart && a.dateStr <= prevEnd) {
        prevEffort += a.effort;
      }
    }

    const effortDeltaPct = prevEffort > 0 ? ((effort - prevEffort) / prevEffort) * 100 : null;
    return { effort, distanceKm, sessions, timeMin, prevEffort, effortDeltaPct };
  };

  const window7d = computeWindow(7);
  const window30d = computeWindow(30);

  // Last 12 ISO weeks ending on getMondayKey(endRef)
  const latestMonday = getMondayKey(endRef);
  const weeklyBuckets = new Map<string, number>();
  for (const a of myActs) {
    const mk = getMondayKey(a.dateStr);
    weeklyBuckets.set(mk, (weeklyBuckets.get(mk) ?? 0) + a.effort);
  }

  const weeklyTrend: HomeWeeklyPoint[] = [];
  for (let i = 11; i >= 0; i--) {
    const ws = addDays(latestMonday, -i * 7);
    const [, m, d] = ws.split("-").map(Number);
    weeklyTrend.push({
      weekStart: ws,
      label: `${formatMonthShort(m)} ${d}`,
      effort: Number((weeklyBuckets.get(ws) ?? 0).toFixed(1)),
    });
  }
  const avgWeeklyEffort =
    weeklyTrend.reduce((sum, w) => sum + w.effort, 0) / Math.max(1, weeklyTrend.length);

  // 3-row ladder neighbourhood centered on athlete (1 above, you, 1 below)
  const myIdx = standings.findIndex((s) => s.name === athlete);
  const winSize = Math.min(3, standings.length);
  let sliceStart = Math.max(0, myIdx - Math.floor(winSize / 2));
  if (sliceStart + winSize > standings.length) {
    sliceStart = Math.max(0, standings.length - winSize);
  }
  const neighbourhood = standings.slice(sliceStart, sliceStart + winSize);

  const ahead =
    myIdx > 0
      ? {
          name: standings[myIdx - 1].name,
          rank: standings[myIdx - 1].rank,
          gap: standings[myIdx - 1].effort - standing.effort,
        }
      : null;

  const leadOverSecond =
    myIdx === 0 && standings.length > 1
      ? {
          name: standings[1].name,
          gap: standing.effort - standings[1].effort,
        }
      : null;

  return {
    standing,
    totalAthletes: standings.length,
    teamSharePct: teamTotal > 0 ? (standing.effort / teamTotal) * 100 : 0,
    streaks,
    lastActiveDateStr,
    teamScoreboard: {
      teamTotals,
      leadTeam,
      leadDiff,
      myTeamEffort,
      oppTeamEffort,
      oppTeamName,
      latestMonthLabel: latestMonthNum > 0 ? formatMonthShort(latestMonthNum) : "",
      latestMonthByTeam,
    },
    window7d,
    window30d,
    weeklyTrend,
    avgWeeklyEffort,
    neighbourhood,
    ahead,
    leadOverSecond,
    recentActivities: mySorted.slice(0, 2),
  };
}

