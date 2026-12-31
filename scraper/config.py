import json
import os
from pathlib import Path
from typing import Any, Dict, Optional
from dotenv import load_dotenv

# Load environment variables from .env if present
load_dotenv()

REPO_ROOT = Path(__file__).resolve().parent.parent
SEASONS_CONFIG_PATH = REPO_ROOT / "seasons.json"


def _load_seasons_file() -> tuple[int, Dict[int, Dict[str, Any]]]:
    with SEASONS_CONFIG_PATH.open("r", encoding="utf-8") as f:
        raw = json.load(f)
    default_year = int(raw["defaultYear"])
    seasons: Dict[int, Dict[str, Any]] = {}
    for key, cfg in (raw.get("seasons") or {}).items():
        yr = int(cfg.get("year") or key)
        seasons[yr] = cfg
    if not seasons:
        raise ValueError(f"No seasons configured in {SEASONS_CONFIG_PATH}")
    if default_year not in seasons:
        default_year = max(seasons.keys())
    return default_year, seasons


DEFAULT_SEASON_YEAR, SEASONS = _load_seasons_file()


def get_season_config(year: Optional[int] = None) -> Dict[str, Any]:
    """Returns the season config for `year`, falling back to the highest configured year."""
    if year is not None and year in SEASONS:
        return SEASONS[year]
    if year is None and DEFAULT_SEASON_YEAR in SEASONS:
        return SEASONS[DEFAULT_SEASON_YEAR]
    return SEASONS[max(SEASONS.keys())]


def is_team_season(year: Optional[int] = None) -> bool:
    """Returns True when the season has 2+ configured teams."""
    return len(get_season_config(year).get("teams") or []) >= 2

# Strava Config
STRAVA_CLUB_ID = os.getenv("STRAVA_CLUB_ID") or "1346373"
STRAVA_SESSION_COOKIE = os.getenv("STRAVA_SESSION_COOKIE", "")

# Timezone
TIMEZONE = "Pacific/Auckland"

# Webhook Configs
DISCORD_WEBHOOK_URL = os.getenv("DISCORD_WEBHOOK_URL", "")
ALERT_WEBHOOK_URL = os.getenv("ALERT_WEBHOOK_URL", "")
SHEET_WEBHOOK_URL = os.getenv("SHEET_WEBHOOK_URL", "")
WEBHOOK_SECRET_KEY = os.getenv("WEBHOOK_SECRET_KEY") or "sleep-comp-secret-key"
DASHBOARD_URL = os.getenv("DASHBOARD_URL") or "https://strava-dashboard.trisanhuynh.workers.dev"
ROUTES_INGEST_URL = os.getenv("ROUTES_INGEST_URL", "").strip()
ROUTES_INGEST_TOKEN = os.getenv("ROUTES_INGEST_TOKEN", "").strip()
SHEET_CSV_URL = (
    os.getenv("SHEET_CSV_URL")
    or "https://docs.google.com/spreadsheets/d/e/2PACX-1vRePCvC9b_RY80n7ulOgVQQwKEWi5GZm8gDeyl7UTaTBONtAOqOsNgGGRm5R9vQtoospZ7RaPbIupBp/pub?gid=0&single=true&output=csv"
)

# Polling Interval (in minutes)
POLL_INTERVAL_MINUTES = int(os.getenv("POLL_INTERVAL_MINUTES", "60"))

_default_season = get_season_config(DEFAULT_SEASON_YEAR)

# Backwards-compatible constants derived from default season in seasons.json
TEAMS = {t["id"]: list(t["members"]) for t in _default_season["teams"]}
MULTIPLIERS = dict(_default_season["multipliers"])
SPECIAL_MULTIPLIERS = (_default_season.get("paceRules") or {}).get("byAthlete") or {}

# Discord User IDs for @mentions
DISCORD_IDS = {
    "Srikar": "258466487012950018",
    "Wilco": "295065586797510658",
    "Trisan": "481967966657839107",
    "Jared": "273345887550439425",
    "Raymond": "581670531284074496",
    "Minnie": "608938431720194069",
    "Grace": "975644415852957736",
    "Chaomin": "608938431720194069",
    "Ravi": "328750094016970752",
    "Andy": "529931472233168908",
    "Scott": "635006091734024192",
    "Ben": "326226967160553472",
    "Tommy": "251433215481348096",
    "Jinchien": "423613231974842378"
}

DISCORD_COLOR = 15548997  # Strava Orange/Red

DISCORD_PHRASES = [
    "{name} completed a {type}!",
    "{name} just completed a {type}!",
    "{name} conquered a {type}!",
    "{name} powered through a {type}!",
    "{name} triumphantly completed a {type}!",
    "{name} mastered a {type}!",
    "{name} soared through a {type}!",
    "{name} crushed a {type}!",
    "{name} courageously conquered a {type}!",
    "{name} absolutely destroyed a {type}!",
    "{name} sailed through a {type}!",
    "{name} magnificently finished a {type}!",
    "{name} casually knocked out a {type}!",
    "{name} dominated a {type}!",
    "{name} supercharged their day with a {type}!",
    "{name} excelled in a {type}!",
    "{name} brought their A-game to a {type}!",
    "{name} impressed everyone during a {type}!",
    "{name} delivered a legendary {type}!",
    "{name} inspired the team with a {type}!",
    "{name} amazed everyone with a {type}!",
    "{name} smiled their way through a {type}!",
    "{name} stormed across the finish line of a {type}!",
    "{name} had a fantastic time on a {type}!",
    "{name} is feeling stronger than ever after that {type}!",
    "Legend has it {name} just set the standard with that {type}!",
    "Hats off to {name} for completing a {type}!",
    "Everyone give it up for the incredible {type} that {name} just did!",
    "Give a huge round of applause for {name}, who just completed a {type}!",
    "Successfully completed a {type} with flying colors: {name}!",
    "The prophecy has been fulfilled: {name} achieved greatness in a {type}!",
    "With pure determination, {name} finished a {type} today!"
]


def to_title_case(s: str) -> str:
    """Formats string to Title Case."""
    if not s:
        return ""
    return s.strip().capitalize()


def get_team(first_name: str, year: Optional[int] = None) -> str:
    """Finds team for athlete by first name for the given season year."""
    name = to_title_case(first_name)
    season = get_season_config(year)
    for team in season.get("teams") or []:
        members = team.get("members") or []
        if any(m.lower() == name.lower() for m in members):
            return str(team["id"])
    return "Other"


def _get_team_entry(team_id: str, year: Optional[int] = None) -> Optional[Dict[str, Any]]:
    season = get_season_config(year)
    for team in season.get("teams") or []:
        if str(team.get("id")) == str(team_id):
            return team
    return None


def get_team_label(team_id: str, year: Optional[int] = None) -> str:
    """Returns display label for a team from seasons.json (e.g. 'Team Ravi')."""
    entry = _get_team_entry(team_id, year=year)
    if entry and entry.get("label"):
        return str(entry["label"])
    return f"Team {team_id}" if team_id else "Other"


def get_team_color_hex(team_id: str, year: Optional[int] = None, theme: str = "dark") -> str:
    """Returns hex color string for a team from seasons.json."""
    entry = _get_team_entry(team_id, year=year)
    color = (entry or {}).get("color") or {}
    val = color.get(theme) or color.get("dark") or color.get("light")
    if isinstance(val, str) and val.strip().startswith("#"):
        return val.strip()
    return "#64748B"


def get_team_color_int(team_id: str, year: Optional[int] = None) -> int:
    """Returns 24-bit integer color for Discord embeds from seasons.json."""
    hex_str = get_team_color_hex(team_id, year=year, theme="dark").lstrip("#")
    try:
        if len(hex_str) == 6:
            return int(hex_str, 16)
    except ValueError:
        pass
    return DISCORD_COLOR


def _find_pace_rule(
    activity_type: str, first_name: str, season: Dict[str, Any]
) -> Optional[Dict[str, Any]]:
    """Find per-athlete pace rule override, falling back to global pace rule for the sport."""
    name = to_title_case(first_name)
    pace_rules = season.get("paceRules") or {}
    by_athlete = pace_rules.get("byAthlete") or {}
    athlete_rules = by_athlete.get(name) or {}
    if activity_type in athlete_rules:
        return athlete_rules[activity_type]
    global_rules = pace_rules.get("global") or {}
    if activity_type in global_rules:
        return global_rules[activity_type]
    return None


def get_multiplier(
    activity_type: str, first_name: str, pace: float, year: Optional[int] = None
) -> float:
    """Calculates effort multiplier based on activity type, athlete, pace rules, and season."""
    season = get_season_config(year)
    rule = _find_pace_rule(activity_type, first_name, season)
    if rule and pace > float(rule["threshold"]):
        return float(rule["multiplier"])
    multipliers = season.get("multipliers") or {}
    return float(multipliers.get(activity_type, 0.0))


def get_effective_distance(
    dist_km: float,
    activity_type: str,
    first_name: str,
    pace: float,
    duration_min: Optional[float] = None,
    year: Optional[int] = None,
) -> float:
    """Calculates effective weighted distance, applying optional pace caps and time-based rates."""
    season = get_season_config(year)
    mult = get_multiplier(activity_type, first_name, pace, year=year)
    effort = dist_km * mult

    rule = _find_pace_rule(activity_type, first_name, season)
    if rule and pace > float(rule["threshold"]):
        max_per_hour = rule.get("maxEffortPerHour")
        if max_per_hour is not None and float(max_per_hour) > 0:
            if duration_min is not None and duration_min > 0:
                hours = duration_min / 60.0
            elif dist_km > 0 and pace > 0:
                hours = (dist_km * pace) / 60.0
            else:
                hours = 0.0
            if hours > 0:
                effort = min(effort, hours * float(max_per_hour))

    if effort == 0.0:
        time_rates = season.get("timeBasedMultipliers") or {}
        rate = time_rates.get(activity_type)
        if rate is not None and duration_min is not None and duration_min > 0:
            effort = (duration_min / 60.0) * float(rate)

    return round(effort, 2)


def format_duration(decimal_minutes: float) -> str:
    """Formats decimal minutes into mm:ss or hh:mm:ss string."""
    if not decimal_minutes or decimal_minutes <= 0:
        return "0:00"
    total_seconds = int(round(decimal_minutes * 60))
    hours = total_seconds // 3600
    minutes = (total_seconds % 3600) // 60
    seconds = total_seconds % 60

    if hours > 0:
        return f"{hours}:{minutes:02d}:{seconds:02d}"
    return f"{minutes}:{seconds:02d}"
