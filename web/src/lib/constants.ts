export const TIMEZONE = "Pacific/Auckland";
export const COMPETITION_YEAR = 2026;
export const COMPETITION_START = "2026-01-01";
export const COMPETITION_END = "2026-12-31";
export const GROUP_DISTANCE_GOAL = 10000;
export const EVEREST_HEIGHT_M = 8849;
export const N_SIMULATIONS = 10000;

export const AUCKLAND_COORDS = { lat: -36.8485, lon: 174.7633 } as const;

export const TEAM_COLORS: Record<string, { light: string; dark: string }> = {
  Ravi: { light: "#2563EB", dark: "#3B82F6" },
  Srikar: { light: "#EA580C", dark: "#F97316" },
};

export function getTeamColor(team: string, isDark: boolean): string {
  const entry = TEAM_COLORS[team];
  if (!entry) return isDark ? "#94A3B8" : "#64748B";
  return isDark ? entry.dark : entry.light;
}

export const ATHLETE_PALETTE: string[] = [
  "#38BDF8",
  "#F97316",
  "#A78BFA",
  "#34D399",
  "#F43F5E",
  "#EAB308",
  "#60A5FA",
  "#FB923C",
  "#2DD4BF",
  "#E879F9",
  "#94A3B8",
  "#A3E635",
];

export const DAYS_OF_WEEK = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export interface DistanceLandmark {
  name: string;
  country: string;
  lat: number;
  lon: number;
  km: number;
}

// Eastern-Hemisphere destinations from Auckland so great-circle arcs never wrap the antimeridian
export const DISTANCE_LANDMARKS: DistanceLandmark[] = [
  { name: "Auckland Harbour Bridge", country: "NZ", lat: -36.8303, lon: 174.7453, km: 3 },
  { name: "Mission Bay", country: "NZ", lat: -36.8505, lon: 174.8315, km: 6 },
  { name: "Rangitoto Summit", country: "NZ", lat: -36.7869, lon: 174.8602, km: 11 },
  { name: "Waiheke Island", country: "NZ", lat: -36.798, lon: 175.08, km: 29 },
  { name: "Warkworth", country: "NZ", lat: -36.4, lon: 174.6667, km: 51 },
  { name: "Hamilton", country: "NZ", lat: -37.787, lon: 175.2793, km: 114 },
  { name: "Tauranga", country: "NZ", lat: -37.6878, lon: 176.1651, km: 155 },
  { name: "Rotorua", country: "NZ", lat: -38.1368, lon: 176.2497, km: 194 },
  { name: "Taupo", country: "NZ", lat: -38.6857, lon: 176.0702, km: 234 },
  { name: "New Plymouth", country: "NZ", lat: -39.0556, lon: 174.0752, km: 253 },
  { name: "Napier", country: "NZ", lat: -39.4928, lon: 176.912, km: 349 },
  { name: "Wellington", country: "NZ", lat: -41.2865, lon: 174.7762, km: 494 },
  { name: "Nelson", country: "NZ", lat: -41.2706, lon: 173.284, km: 508 },
  { name: "Christchurch", country: "NZ", lat: -43.5321, lon: 172.6362, km: 765 },
  { name: "Queenstown", country: "NZ", lat: -45.0312, lon: 168.6626, km: 1044 },
  { name: "Dunedin", country: "NZ", lat: -45.8788, lon: 170.5028, km: 1065 },
  { name: "Norfolk Island", country: "Australia", lat: -29.0408, lon: 167.9547, km: 1075 },
  { name: "Invercargill", country: "NZ", lat: -46.4132, lon: 168.3538, km: 1189 },
  { name: "Noumea", country: "New Caledonia", lat: -22.2758, lon: 166.458, km: 1807 },
  { name: "Sydney", country: "Australia", lat: -33.8688, lon: 151.2093, km: 2156 },
  { name: "Brisbane", country: "Australia", lat: -27.4698, lon: 153.0251, km: 2289 },
  { name: "Melbourne", country: "Australia", lat: -37.8136, lon: 144.9631, km: 2626 },
  { name: "Adelaide", country: "Australia", lat: -34.9285, lon: 138.6007, km: 3245 },
  { name: "Cairns", country: "Australia", lat: -16.9186, lon: 145.7781, km: 3604 },
  { name: "Darwin", country: "Australia", lat: -12.4634, lon: 130.8456, km: 5136 },
  { name: "Perth", country: "Australia", lat: -31.9505, lon: 115.8605, km: 5347 },
  { name: "Bali", country: "Indonesia", lat: -8.4095, lon: 115.1889, km: 6755 },
  { name: "Jakarta", country: "Indonesia", lat: -6.2088, lon: 106.8456, km: 7635 },
  { name: "Manila", country: "Philippines", lat: 14.5995, lon: 120.9842, km: 8023 },
  { name: "Singapore", country: "Singapore", lat: 1.3521, lon: 103.8198, km: 8417 },
  { name: "Tokyo", country: "Japan", lat: 35.6762, lon: 139.6503, km: 8842 },
  { name: "Hong Kong", country: "China", lat: 22.3193, lon: 114.1694, km: 9140 },
  { name: "Bangkok", country: "Thailand", lat: 13.7563, lon: 100.5018, km: 9573 },
  { name: "Seoul", country: "South Korea", lat: 37.5665, lon: 126.978, km: 9622 },
  { name: "New Delhi", country: "India", lat: 28.6139, lon: 77.209, km: 12488 },
  { name: "Dubai", country: "UAE", lat: 25.2048, lon: 55.2708, km: 14202 },
];
