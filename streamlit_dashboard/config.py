import datetime

# --- Competition Dates ---
COMPETITION_START_DATE = datetime.date(2026, 1, 1)
COMPETITION_END_DATE = datetime.date(2026, 12, 31)

# --- Simulation Settings ---
N_SIMULATIONS = 10000

# --- Goals ---
GROUP_DISTANCE_GOAL = 10000

# Annual Distance Goals (km)
INDIVIDUAL_GOALS = {
    "Trisan": 1500,
    "Scott": 1200,
    "Andy": 1000,
    "Ravi": 1200,
    "Ben": 800,
    "Jared": 1000,
    "Wilco": 1000,
    "Srikar": 1000,
    "Raymond": 800,
    "Tommy": 1000,
    "Minnie": 500,
    "Grace": 500,
    "Chaomin": 500,
}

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
