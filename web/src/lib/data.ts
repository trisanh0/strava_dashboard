import Papa from "papaparse";
import { TIMEZONE } from "./constants";

export interface Activity {
  id: string;
  name: string;
  team: string;
  /** Calendar date in YYYY-MM-DD (timezone-neutral) */
  dateStr: string;
  year: number;
  /** Format: YYYY-MM */
  month: string;
  /** 1-12 */
  monthNum: number;
  /** 0 = Monday .. 6 = Sunday */
  weekday: number;
  distanceKm: number;
  effort: number;
  timeMin: number;
  pace: number;
  elevationM: number;
  type: string;
}

export interface LoadResult {
  activities: Activity[];
  source: "live" | "cache" | "snapshot";
  loadedAt: Date;
}

interface RawRow {
  ID?: string;
  Name?: string;
  Team?: string;
  Date?: string;
  "Distance (km)"?: string;
  Effort?: string;
  "Time (min)"?: string;
  "Pace (min/km)"?: string;
  "Elevation (m)"?: string;
  Type?: string;
}

function toNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/,/g, "").trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

/** Parse M/D/YYYY or YYYY-MM-DD into a timezone-safe YYYY-MM-DD calendar string. */
function parseDateStr(raw: string): { dateStr: string; year: number; monthNum: number; day: number } | null {
  const s = raw.trim();
  if (!s) return null;

  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (slashMatch) {
    const m = Number(slashMatch[1]);
    const d = Number(slashMatch[2]);
    const y = Number(slashMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return {
        dateStr: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
        year: y,
        monthNum: m,
        day: d,
      };
    }
  }

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return {
        dateStr: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
        year: y,
        monthNum: m,
        day: d,
      };
    }
  }

  return null;
}

/** Return Monday=0 .. Sunday=6 for a YYYY-MM-DD date without DST shifts. */
export function getIsoWeekday(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return (utcDay + 6) % 7;
}

export function getNzToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function addDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export function daysBetween(startStr: string, endStr: string): number {
  const [y1, m1, d1] = startStr.split("-").map(Number);
  const [y2, m2, d2] = endStr.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

export function parseCsvActivities(csvText: string): Activity[] {
  const parsed = Papa.parse<RawRow>(csvText, {
    header: true,
    skipEmptyLines: true,
  });

  const out: Activity[] = [];
  for (let i = 0; i < parsed.data.length; i++) {
    const row = parsed.data[i];
    const name = (row.Name ?? "").trim();
    const team = (row.Team ?? "").trim();
    const dateRaw = (row.Date ?? "").trim();
    if (!name || !team || !dateRaw) continue;

    const dt = parseDateStr(dateRaw);
    if (!dt) continue;

    const type = (row.Type ?? "").trim() || "Workout";
    const distanceKm = toNumber(row["Distance (km)"]);
    const effort = toNumber(row.Effort);
    const timeMin = toNumber(row["Time (min)"]);
    const rawPace = toNumber(row["Pace (min/km)"]);
    const pace = rawPace > 0 ? rawPace : distanceKm > 0 && timeMin > 0 ? timeMin / distanceKm : 0;
    const elevationM = toNumber(row["Elevation (m)"]);

    out.push({
      id: (row.ID ?? "").trim() || `row-${i}`,
      name,
      team,
      dateStr: dt.dateStr,
      year: dt.year,
      month: `${dt.year}-${String(dt.monthNum).padStart(2, "0")}`,
      monthNum: dt.monthNum,
      weekday: getIsoWeekday(dt.dateStr),
      distanceKm,
      effort,
      timeMin,
      pace,
      elevationM,
      type,
    });
  }

  return out;
}

export async function loadActivities(forceRefresh = false): Promise<LoadResult> {
  const proxyUrl = forceRefresh ? "/api/sheet?refresh=1" : "/api/sheet";

  try {
    const res = await fetch(proxyUrl);
    if (res.ok) {
      const text = await res.text();
      const sourceHeader = res.headers.get("X-Data-Source");
      const source: LoadResult["source"] =
        sourceHeader === "live" ? "live" : sourceHeader === "cache" ? "cache" : "snapshot";
      return {
        activities: parseCsvActivities(text),
        source,
        loadedAt: new Date(),
      };
    }
  } catch {
    // Fall back to static snapshot
  }

  const fallback = await fetch("/data-2026.csv");
  if (!fallback.ok) {
    throw new Error(`Failed to load activity data (HTTP ${fallback.status}).`);
  }
  const text = await fallback.text();
  return {
    activities: parseCsvActivities(text),
    source: "snapshot",
    loadedAt: new Date(),
  };
}
