import datetime

# --- Timezone ---
TIMEZONE = "Pacific/Auckland"

# --- Competition Dates ---
COMPETITION_START_DATE = datetime.date(2026, 1, 1)
COMPETITION_END_DATE = datetime.date(2026, 12, 31)

# --- Simulation Settings ---
N_SIMULATIONS = 10000

# --- Goals ---
GROUP_DISTANCE_GOAL = 10000

# --- Data Source ---
SHEET_URL = (
    "https://docs.google.com/spreadsheets/d/e/"
    "2PACX-1vRePCvC9b_RY80n7ulOgVQQwKEWi5GZm8gDeyl7UTaTBONtAOqOsNgGGRm5R9vQtoospZ7RaPbIupBp/"
    "pub?gid=0&single=true&output=csv"
)

# --- Data Schema ---
REQUIRED_COLUMNS = ["Team", "Date", "Name"]
STRING_COLUMNS = ["Team", "Type", "Name"]
NUMERIC_COLUMNS = ["Distance (km)", "Effort", "Time (min)", "Elevation (m)"]

# --- Team Colors ---
TEAM_COLORS = {
    "Ravi": "#1f77b4",
    "Srikar": "#ff7f0e",
}

# --- UI Constants ---
DAYS_OF_WEEK = [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
]

# --- Year in Review Landmarks ---
AUCKLAND_COORDS = (-36.8485, 174.7633)
EVEREST_HEIGHT_M = 8849.0

# Great-circle distances from Auckland (Eastern Hemisphere so PyDeck arcs never wrap)
DISTANCE_LANDMARKS = [
    {"name": "Auckland Harbour Bridge", "country": "NZ", "lat": -36.8303, "lon": 174.7453, "km": 3},
    {"name": "Mission Bay", "country": "NZ", "lat": -36.8505, "lon": 174.8315, "km": 6},
    {"name": "Rangitoto Summit", "country": "NZ", "lat": -36.7869, "lon": 174.8602, "km": 11},
    {"name": "Waiheke Island", "country": "NZ", "lat": -36.7980, "lon": 175.0800, "km": 29},
    {"name": "Warkworth", "country": "NZ", "lat": -36.4000, "lon": 174.6667, "km": 51},
    {"name": "Hamilton", "country": "NZ", "lat": -37.7870, "lon": 175.2793, "km": 114},
    {"name": "Tauranga", "country": "NZ", "lat": -37.6878, "lon": 176.1651, "km": 155},
    {"name": "Rotorua", "country": "NZ", "lat": -38.1368, "lon": 176.2497, "km": 194},
    {"name": "Taupō", "country": "NZ", "lat": -38.6857, "lon": 176.0702, "km": 234},
    {"name": "New Plymouth", "country": "NZ", "lat": -39.0556, "lon": 174.0752, "km": 253},
    {"name": "Napier", "country": "NZ", "lat": -39.4928, "lon": 176.9120, "km": 349},
    {"name": "Wellington", "country": "NZ", "lat": -41.2865, "lon": 174.7762, "km": 494},
    {"name": "Nelson", "country": "NZ", "lat": -41.2706, "lon": 173.2840, "km": 508},
    {"name": "Christchurch", "country": "NZ", "lat": -43.5321, "lon": 172.6362, "km": 765},
    {"name": "Queenstown", "country": "NZ", "lat": -45.0312, "lon": 168.6626, "km": 1044},
    {"name": "Dunedin", "country": "NZ", "lat": -45.8788, "lon": 170.5028, "km": 1065},
    {"name": "Norfolk Island", "country": "Australia", "lat": -29.0408, "lon": 167.9547, "km": 1075},
    {"name": "Invercargill", "country": "NZ", "lat": -46.4132, "lon": 168.3538, "km": 1189},
    {"name": "Nouméa", "country": "New Caledonia", "lat": -22.2758, "lon": 166.4580, "km": 1807},
    {"name": "Sydney", "country": "Australia", "lat": -33.8688, "lon": 151.2093, "km": 2156},
    {"name": "Brisbane", "country": "Australia", "lat": -27.4698, "lon": 153.0251, "km": 2289},
    {"name": "Melbourne", "country": "Australia", "lat": -37.8136, "lon": 144.9631, "km": 2626},
    {"name": "Adelaide", "country": "Australia", "lat": -34.9285, "lon": 138.6007, "km": 3245},
    {"name": "Cairns", "country": "Australia", "lat": -16.9186, "lon": 145.7781, "km": 3604},
    {"name": "Darwin", "country": "Australia", "lat": -12.4634, "lon": 130.8456, "km": 5136},
    {"name": "Perth", "country": "Australia", "lat": -31.9505, "lon": 115.8605, "km": 5347},
    {"name": "Bali", "country": "Indonesia", "lat": -8.4095, "lon": 115.1889, "km": 6755},
    {"name": "Jakarta", "country": "Indonesia", "lat": -6.2088, "lon": 106.8456, "km": 7635},
    {"name": "Manila", "country": "Philippines", "lat": 14.5995, "lon": 120.9842, "km": 8023},
    {"name": "Singapore", "country": "Singapore", "lat": 1.3521, "lon": 103.8198, "km": 8417},
    {"name": "Tokyo", "country": "Japan", "lat": 35.6762, "lon": 139.6503, "km": 8842},
    {"name": "Hong Kong", "country": "China", "lat": 22.3193, "lon": 114.1694, "km": 9140},
    {"name": "Bangkok", "country": "Thailand", "lat": 13.7563, "lon": 100.5018, "km": 9573},
    {"name": "Seoul", "country": "South Korea", "lat": 37.5665, "lon": 126.9780, "km": 9622},
    {"name": "New Delhi", "country": "India", "lat": 28.6139, "lon": 77.2090, "km": 12488},
    {"name": "Dubai", "country": "UAE", "lat": 25.2048, "lon": 55.2708, "km": 14202},
]

ELEVATION_LANDMARKS = [
    ("Mt Eden", 196),
    ("Rangitoto", 260),
    ("Sky Tower", 328),
    ("Mt Taranaki", 2518),
    ("Mt Ruapehu", 2797),
    ("Aoraki / Mt Cook", 3724),
    ("Mt Everest", 8849),
]
