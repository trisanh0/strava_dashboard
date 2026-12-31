import rawSeasons from "../../../seasons.json";

export interface TeamColorPair {
  light: string;
  dark: string;
}

export interface TeamRampPair {
  light: [string, string, string, string];
  dark: [string, string, string, string];
}

export interface TeamConfig {
  id: string;
  label: string;
  shortLabel: string;
  color: TeamColorPair;
  matrixRamp?: TeamRampPair;
  mapRamp?: TeamRampPair;
  members: string[];
}

export interface PaceRule {
  threshold: number;
  multiplier: number;
  maxEffortPerHour?: number;
}

export interface SeasonConfig {
  year: number;
  start: string;
  end: string;
  groupDistanceGoal: number;
  routesFallback?: string;
  teams: TeamConfig[];
  multipliers: Record<string, number>;
  timeBasedMultipliers?: Record<string, number>;
  paceRules?: {
    global?: Record<string, PaceRule>;
    byAthlete?: Record<string, Record<string, PaceRule>>;
  };
}

interface RawSeasonsFile {
  defaultYear: number;
  reviewYear?: number;
  seasons: Record<string, SeasonConfig>;
}

const parsed = rawSeasons as unknown as RawSeasonsFile;

export const SEASONS_BY_YEAR: Record<number, SeasonConfig> = {};
for (const [key, cfg] of Object.entries(parsed.seasons)) {
  const year = Number(cfg.year || key);
  if (Number.isFinite(year)) {
    SEASONS_BY_YEAR[year] = { ...cfg, year };
  }
}

export const AVAILABLE_YEARS: number[] = Object.keys(SEASONS_BY_YEAR)
  .map(Number)
  .sort((a, b) => a - b);

export const DEFAULT_SEASON_YEAR: number =
  parsed.defaultYear in SEASONS_BY_YEAR
    ? parsed.defaultYear
    : AVAILABLE_YEARS[AVAILABLE_YEARS.length - 1];

export const REVIEW_SEASON_YEAR: number =
  typeof parsed.reviewYear === "number" && parsed.reviewYear in SEASONS_BY_YEAR
    ? parsed.reviewYear
    : DEFAULT_SEASON_YEAR;

export function getActiveSeasonYear(todayStr: string): number {
  const calYear = Number(todayStr.slice(0, 4));
  if (Number.isFinite(calYear) && calYear in SEASONS_BY_YEAR) {
    return calYear;
  }
  return DEFAULT_SEASON_YEAR;
}

export function getSeason(year: number): SeasonConfig {
  return SEASONS_BY_YEAR[year] ?? SEASONS_BY_YEAR[DEFAULT_SEASON_YEAR];
}

export function getSeasonTeamIds(season: SeasonConfig): string[] {
  return season.teams.map((t) => t.id);
}

export function isTeamSeason(season: SeasonConfig): boolean {
  return season.teams.length >= 2;
}

export function getTeamConfig(teamId: string, season?: SeasonConfig): TeamConfig | undefined {
  if (season) {
    const found = season.teams.find((t) => t.id === teamId);
    if (found) return found;
  }
  for (const s of Object.values(SEASONS_BY_YEAR)) {
    const found = s.teams.find((t) => t.id === teamId);
    if (found) return found;
  }
  return undefined;
}

export function getTeamColor(teamId: string, isDark: boolean, season?: SeasonConfig): string {
  const entry = getTeamConfig(teamId, season)?.color;
  if (!entry) return isDark ? "#94A3B8" : "#64748B";
  return isDark ? entry.dark : entry.light;
}

export function getTeamLabel(teamId: string, season?: SeasonConfig): string {
  return getTeamConfig(teamId, season)?.label ?? `Team ${teamId}`;
}

export function getTeamShortLabel(teamId: string, season?: SeasonConfig): string {
  return getTeamConfig(teamId, season)?.shortLabel ?? teamId;
}

function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length !== 6) return null;
  const n = Number.parseInt(clean, 16);
  if (Number.isNaN(n)) return null;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixHex(a: string, b: string, t: number): string {
  const ra = hexToRgb(a);
  const rb = hexToRgb(b);
  if (!ra || !rb) return a;
  const ch = (i: number) => Math.round(ra[i] + (rb[i] - ra[i]) * t);
  const toHex = (v: number) => v.toString(16).padStart(2, "0");
  return `#${toHex(ch(0))}${toHex(ch(1))}${toHex(ch(2))}`;
}

function buildFallbackRamp(baseHex: string, isDark: boolean): [string, string, string, string] {
  if (isDark) {
    return [
      mixHex(baseHex, "#0b1120", 0.65),
      mixHex(baseHex, "#0b1120", 0.35),
      baseHex,
      mixHex(baseHex, "#ffffff", 0.25),
    ];
  }
  return [
    mixHex(baseHex, "#ffffff", 0.72),
    mixHex(baseHex, "#ffffff", 0.4),
    baseHex,
    mixHex(baseHex, "#0f172a", 0.28),
  ];
}

export function getTeamMatrixRamp(
  teamId: string,
  isDark: boolean,
  season?: SeasonConfig,
): [string, string, string, string] {
  const explicit = getTeamConfig(teamId, season)?.matrixRamp;
  if (explicit) return isDark ? explicit.dark : explicit.light;
  return buildFallbackRamp(getTeamColor(teamId, isDark, season), isDark);
}

export function getTeamMapRamp(
  teamId: string,
  isDark: boolean,
  season?: SeasonConfig,
): [string, string, string, string] {
  const explicit = getTeamConfig(teamId, season)?.mapRamp;
  if (explicit) return isDark ? explicit.dark : explicit.light;
  return buildFallbackRamp(getTeamColor(teamId, isDark, season), isDark);
}
