import logging
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse
from zoneinfo import ZoneInfo
import requests
from bs4 import BeautifulSoup

from scraper.config import (
    STRAVA_CLUB_ID,
    STRAVA_SESSION_COOKIE,
    TIMEZONE,
    get_effective_distance,
    get_team,
    to_title_case,
)

logger = logging.getLogger(__name__)
NZ_TZ = ZoneInfo(TIMEZONE)


class StravaAuthError(Exception):
    """Raised when Strava rejects or lacks a valid session cookie."""


class StravaFetchError(Exception):
    """Raised when all Strava club feed endpoints fail or return no activities."""


def clean_number(val_str: str) -> float:
    """Extracts floating point number from string (e.g. '10.5 km' -> 10.5)."""
    if not val_str:
        return 0.0
    match = re.search(r"[-+]?\d*\.\d+|\d+", val_str.replace(",", ""))
    return float(match.group()) if match else 0.0


def parse_duration_string(time_str: str) -> float:
    """Parses duration string like '1h 23m', '45m 12s', '1:23:45' into decimal minutes."""
    if not time_str:
        return 0.0

    time_str = time_str.strip().lower()

    # Format: 1:23:45 or 45:12
    if ":" in time_str:
        parts = time_str.split(":")
        try:
            if len(parts) == 3:
                return float(parts[0]) * 60 + float(parts[1]) + float(parts[2]) / 60
            elif len(parts) == 2:
                return float(parts[0]) + float(parts[1]) / 60
        except ValueError:
            pass

    # Format: 1h 23m or 45m 10s
    total_minutes = 0.0
    hours_match = re.search(r"(\d+)\s*h", time_str)
    if hours_match:
        total_minutes += float(hours_match.group(1)) * 60

    min_match = re.search(r"(\d+)\s*m", time_str)
    if min_match:
        total_minutes += float(min_match.group(1))

    sec_match = re.search(r"(\d+)\s*s", time_str)
    if sec_match:
        total_minutes += float(sec_match.group(1)) / 60

    if total_minutes == 0.0:
        total_minutes = clean_number(time_str)

    return round(total_minutes, 2)


def _parse_date_ts_and_ymd(date_str: str, fallback_mdy: str) -> Tuple[int, str]:
    """Parse an ISO timestamp or fallback M/D/YYYY date into (unix_ts, YYYY-MM-DD in NZ time)."""
    if date_str:
        try:
            dt = datetime.fromisoformat(date_str.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            nz_dt = dt.astimezone(NZ_TZ)
            return int(dt.timestamp()), nz_dt.strftime("%Y-%m-%d")
        except ValueError:
            pass
    if fallback_mdy:
        for fmt in ("%m/%d/%Y", "%Y-%m-%d"):
            try:
                dt = datetime.strptime(fallback_mdy.strip(), fmt)
                return 0, dt.strftime("%Y-%m-%d")
            except ValueError:
                continue
    return 0, datetime.now(NZ_TZ).strftime("%Y-%m-%d")


def format_date_mm_dd_yyyy(date_str: str) -> str:
    """Formats ISO date string into M/D/YYYY format in Pacific/Auckland time."""
    if not date_str:
        now = datetime.now(NZ_TZ)
        return f"{now.month}/{now.day}/{now.year}"
    try:
        clean_iso = date_str.replace("Z", "+00:00")
        dt = datetime.fromisoformat(clean_iso)
        if dt.tzinfo is not None:
            dt = dt.astimezone(NZ_TZ)
        return f"{dt.month}/{dt.day}/{dt.year}"
    except Exception:
        pass
    try:
        dt = datetime.strptime(date_str, "%Y-%m-%d")
        return f"{dt.month}/{dt.day}/{dt.year}"
    except Exception:
        pass
    return date_str


def parse_relative_date(date_text: str) -> str:
    """Parses relative and standard date text from Strava feed into M/D/YYYY string in Pacific/Auckland."""
    now = datetime.now(NZ_TZ)
    if not date_text:
        return f"{now.month}/{now.day}/{now.year}"

    text = date_text.strip().lower()

    if "today" in text:
        return f"{now.month}/{now.day}/{now.year}"
    elif "yesterday" in text:
        dt = now - timedelta(days=1)
        return f"{dt.month}/{dt.day}/{dt.year}"

    # Format like "August 30, 2026 at 11:34" or "Aug 30 at 11:34"
    try:
        cleaned = re.sub(r"\s+at\s+.*", "", date_text.strip())
        for fmt in ("%B %d, %Y", "%b %d, %Y"):
            try:
                dt = datetime.strptime(cleaned, fmt)
                return f"{dt.month}/{dt.day}/{dt.year}"
            except ValueError:
                continue
        for fmt in ("%B %d, %Y", "%b %d, %Y"):
            try:
                dt = datetime.strptime(f"{cleaned}, {now.year}", fmt)
                if dt.date() > (now + timedelta(days=1)).date():
                    try:
                        dt = dt.replace(year=now.year - 1)
                    except ValueError:
                        dt = dt.replace(year=now.year - 1, day=28)
                return f"{dt.month}/{dt.day}/{dt.year}"
            except ValueError:
                continue
    except Exception:
        pass

    return f"{now.month}/{now.day}/{now.year}"


class StravaClubScraper:
    def __init__(self, club_id: Optional[str] = None, session_cookie: Optional[str] = None):
        self.club_id = club_id or STRAVA_CLUB_ID
        self.session_cookie = (session_cookie or STRAVA_SESSION_COOKIE).strip()
        self.session = requests.Session()
        self.session.headers.update({
            "User-Agent": (
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/128.0.0.0 Safari/537.36"
            ),
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9",
        })

        if self.session_cookie:
            cookie_header = self.session_cookie
            if not any(k in cookie_header for k in ["_strava4_session", "="]):
                cookie_header = f"_strava4_session={self.session_cookie}"
            self.session.headers["Cookie"] = cookie_header

    def fetch_recent_activities(self) -> List[Dict[str, Any]]:
        """
        Fetches recent activities from the Strava club page.
        Attempts JSON feed endpoints and HTML feed parsing with short retries.
        Raises StravaAuthError on missing/expired sessions and StravaFetchError if all URLs fail.
        """
        if not self.session_cookie:
            raise StravaAuthError("STRAVA_SESSION_COOKIE is missing. Session cookie is required for private club data.")

        candidate_urls = [
            f"https://www.strava.com/clubs/{self.club_id}/feed?feed_type=club&club_id={self.club_id}&num_entries=100",
            f"https://www.strava.com/clubs/{self.club_id}/feed?feed_type=club&club_id={self.club_id}",
            f"https://www.strava.com/clubs/{self.club_id}/feed",
            f"https://www.strava.com/dashboard/feed?feed_type=club&club_id={self.club_id}&num_entries=100",
            f"https://www.strava.com/clubs/{self.club_id}/recent_activity?num_entries=100",
            f"https://www.strava.com/clubs/{self.club_id}/recent_activity",
            f"https://www.strava.com/clubs/{self.club_id}",
        ]

        headers_ajax = {
            "Accept": "text/javascript, application/json, text/html, */*; q=0.01",
            "X-Requested-With": "XMLHttpRequest",
            "Referer": f"https://www.strava.com/clubs/{self.club_id}",
        }

        max_attempts = 2
        diagnostics: List[tuple[str, str, str]] = []
        saw_403 = False

        for url in candidate_urls:
            res = None
            last_err: Optional[str] = None
            for attempt in range(1, max_attempts + 1):
                res = None
                try:
                    res = self.session.get(url, headers=headers_ajax, timeout=15)
                except requests.RequestException as e:
                    last_err = f"{type(e).__name__}: {e}"
                    logger.warning(f"Error checking {url} (attempt {attempt}/{max_attempts}): {last_err}")
                    if attempt < max_attempts:
                        time.sleep(2.0)
                    continue

                if res.status_code == 429 or res.status_code >= 500:
                    last_err = f"HTTP {res.status_code}"
                    logger.warning(f"Transient HTTP {res.status_code} for {url} (attempt {attempt}/{max_attempts})")
                    if attempt < max_attempts:
                        time.sleep(2.0)
                    continue
                break

            if res is None:
                diagnostics.append((url, last_err or "Request failed", ""))
                continue

            final_url = str(res.url or "")
            final_path = urlparse(final_url).path.lower()
            logger.info(f"Checking feed URL {url} -> HTTP {res.status_code} (len: {len(res.text)})")
            diagnostics.append((url, f"HTTP {res.status_code}", final_url))

            if (
                "login" in final_url.lower()
                or "/onboarding" in final_path
                or "/session" in final_path
                or res.status_code == 401
            ):
                raise StravaAuthError(
                    f"Strava rejected session cookie (HTTP {res.status_code}, redirected to {final_url}). "
                    "Refresh STRAVA_SESSION_COOKIE."
                )

            if res.status_code == 403:
                saw_403 = True
                continue

            if res.status_code == 200:
                # 1. Try JSON parsing
                try:
                    data = res.json()
                    activities = self._parse_json_feed(data)
                    if activities:
                        logger.info(f"Successfully parsed {len(activities)} activities from {url} JSON.")
                        return activities
                except Exception:
                    pass

                # 2. Try HTML parsing
                activities = self._parse_html_feed(res.text)
                if activities:
                    logger.info(f"Successfully parsed {len(activities)} activities from {url} HTML.")
                    return activities

        summary = "; ".join(
            f"{status} ({url.replace('https://www.strava.com', '')})"
            for url, status, _ in diagnostics
        )
        if saw_403:
            raise StravaFetchError(
                f"Strava blocked or returned 0 activities (likely CloudFront/WAF HTTP 403 on datacenter IP). Attempts: {summary}"
            )
        raise StravaFetchError(
            f"All candidate URLs checked for club {self.club_id} but 0 activities matched. Attempts: {summary}"
        )

    def _parse_json_feed(self, data: Any) -> List[Dict[str, Any]]:
        """Parses Strava internal JSON feed models and modern entry structures."""
        activities = []
        entries = []

        if isinstance(data, dict):
            entries = data.get("entries") or data.get("models") or data.get("activities") or []
        elif isinstance(data, list):
            entries = data

        expanded = []
        for item in entries:
            if isinstance(item, dict) and item.get("entity") == "GroupActivity":
                for ga in item.get("rowData", {}).get("activities", []):
                    expanded.append({
                        "entity": "Activity",
                        "activity": {
                            "athlete": {
                                "firstName": ga.get("athlete_firstname") or (ga.get("athlete_name") or "").split()[0],
                                "athleteName": ga.get("athlete_name") or ""
                            },
                            "type": ga.get("type") or "Workout",
                            "activityName": ga.get("name") or ga.get("type") or "Workout",
                            "id": ga.get("activity_id") or ga.get("entity_id") or "",
                            "startDate": ga.get("start_date") or ga.get("start_date_local"),
                            "stats": ga.get("stats", []),
                            "elapsedTime": ga.get("elapsed_time")
                        }
                    })
            else:
                expanded.append(item)
        entries = expanded

        for item in entries:
            try:
                # Handle modern feed entry: { "entity": "Activity", "activity": { ... } }
                if isinstance(item, dict) and item.get("activity"):
                    act = item["activity"]
                    if item.get("entity") and item["entity"] != "Activity":
                        continue

                    athlete = act.get("athlete") or {}
                    first_name = to_title_case(athlete.get("firstName") or athlete.get("athleteName", "").split()[0])
                    last_name = " ".join(athlete.get("athleteName", "").split()[1:]) if len(athlete.get("athleteName", "").split()) > 1 else ""
                    
                    activity_type = act.get("type") or "Workout"
                    title = act.get("activityName") or activity_type
                    activity_id = str(act.get("id") or "")
                    date_str = act.get("startDate") or datetime.now(NZ_TZ).isoformat()

                    dist_km = 0.0
                    duration_min = 0.0
                    pace = 0.0
                    elevation = 0.0

                    # Parse stats array: [{ "key": "stat_one", "value": "..." }, { "key": "stat_one_subtitle", "value": "Distance" }]
                    stats = act.get("stats", [])
                    stat_map = {}
                    for s in stats:
                        k = s.get("key")
                        v = s.get("value") or ""
                        if k and v:
                            stat_map[k] = v

                    for prefix in ["stat_one", "stat_two", "stat_three", "stat_four"]:
                        sub_key = f"{prefix}_subtitle"
                        val_key = prefix
                        if sub_key in stat_map and val_key in stat_map:
                            subtitle = stat_map[sub_key].lower()
                            val_raw = stat_map[val_key]
                            val_clean = re.sub(r"<[^>]+>", " ", val_raw).strip()

                            if "dist" in subtitle:
                                if "meter" in val_clean.lower() or " m" in val_clean.lower():
                                    dist_km = round(clean_number(val_clean.replace(",", "")) / 1000.0, 2)
                                else:
                                    dist_km = clean_number(val_clean)
                            elif "elev" in subtitle:
                                elevation = clean_number(val_clean)
                            elif "time" in subtitle:
                                duration_min = parse_duration_string(val_clean)
                            elif "pace" in subtitle:
                                p_match = re.search(r"(\d+):(\d{2})", val_clean)
                                if p_match:
                                    pace = round(float(p_match.group(1)) + float(p_match.group(2)) / 60.0, 2)
                                else:
                                    pace = clean_number(val_clean)

                    if duration_min == 0.0 and act.get("elapsedTime"):
                        duration_min = round(float(act["elapsedTime"]) / 60.0, 2)

                    if pace == 0.0 and dist_km > 0 and duration_min > 0:
                        pace = round(duration_min / dist_km, 2)

                    formatted_date = format_date_mm_dd_yyyy(date_str)
                    start_ts, date_ymd = _parse_date_ts_and_ymd(date_str, formatted_date)
                    activity_year = int(date_ymd[:4]) if len(date_ymd) >= 4 and date_ymd[:4].isdigit() else None

                    team = get_team(first_name, year=activity_year)
                    eff_dist = get_effective_distance(
                        dist_km, activity_type, first_name, pace,
                        duration_min=duration_min, year=activity_year,
                    )

                    athlete_key = f"{first_name}_{last_name[0].upper()}." if last_name else first_name
                    dist_meters = int(round(dist_km * 1000))
                    duration_sec = int(round(duration_min * 60))
                    unique_id = f"{athlete_key}_{dist_meters}_{duration_sec}_{title}".replace(" ", "_")

                    activities.append({
                        "unique_id": unique_id,
                        "first_name": first_name,
                        "team": team,
                        "date": formatted_date,
                        "date_ymd": date_ymd,
                        "start_ts": start_ts,
                        "distance_km": dist_km,
                        "effective_distance_km": eff_dist,
                        "duration_min": duration_min,
                        "pace": pace,
                        "elevation": elevation,
                        "activity_type": activity_type,
                        "title": title,
                        "activity_id": activity_id
                    })
                    continue

                # Handle legacy / API-like JSON models
                athlete = item.get("athlete") or {}
                first_name = to_title_case(athlete.get("firstname") or item.get("athlete_name", "").split()[0])
                last_name = athlete.get("lastname") or ""
                activity_type = item.get("type") or item.get("activity_type") or "Workout"
                title = item.get("name") or item.get("title") or activity_type

                dist_km = round(clean_number(str(item.get("distance", 0))) / (1000 if item.get("distance_in_meters") else 1), 2)
                duration_min = round(clean_number(str(item.get("moving_time", 0))) / (60 if item.get("time_in_seconds") else 1), 2)
                elevation = clean_number(str(item.get("elevation_gain", 0)))

                pace = round(duration_min / dist_km, 2) if dist_km > 0 else 0.0

                date_str = item.get("start_date_local") or item.get("start_date") or ""
                formatted_date = format_date_mm_dd_yyyy(date_str)
                start_ts, date_ymd = _parse_date_ts_and_ymd(date_str, formatted_date)
                activity_year = int(date_ymd[:4]) if len(date_ymd) >= 4 and date_ymd[:4].isdigit() else None

                team = get_team(first_name, year=activity_year)
                eff_dist = get_effective_distance(
                    dist_km, activity_type, first_name, pace,
                    duration_min=duration_min, year=activity_year,
                )
                athlete_key = f"{first_name}_{last_name[0].upper()}." if last_name else first_name
                dist_meters = int(round(dist_km * 1000))
                duration_sec = int(round(duration_min * 60))
                unique_id = f"{athlete_key}_{dist_meters}_{duration_sec}_{title}".replace(" ", "_")

                activities.append({
                    "unique_id": unique_id,
                    "first_name": first_name,
                    "team": team,
                    "date": formatted_date,
                    "date_ymd": date_ymd,
                    "start_ts": start_ts,
                    "distance_km": dist_km,
                    "effective_distance_km": eff_dist,
                    "duration_min": duration_min,
                    "pace": pace,
                    "elevation": elevation,
                    "activity_type": activity_type,
                    "title": title
                })
            except Exception as e:
                logger.debug(f"Error parsing JSON activity model: {e}")

        return activities

    def _parse_html_feed(self, html_text: str) -> List[Dict[str, Any]]:
        """Parses server-rendered HTML activity cards or Next.js payload from Strava feed."""
        activities = []
        soup = BeautifulSoup(html_text, "html.parser")

        # 1. Check Next.js __NEXT_DATA__ script
        next_data_script = soup.find("script", id="__NEXT_DATA__")
        if next_data_script and (next_data_script.string or next_data_script.text):
            try:
                import json
                nd = json.loads(next_data_script.string or next_data_script.text)
                page_props = nd.get("props", {}).get("pageProps", {})
                entries = page_props.get("preFetchedEntries") or page_props.get("entries") or []
                if entries:
                    extracted = self._parse_json_feed(entries)
                    if extracted:
                        logger.info(f"Successfully extracted {len(extracted)} activities from __NEXT_DATA__.")
                        return extracted
            except Exception as e:
                logger.debug(f"Error parsing __NEXT_DATA__: {e}")

        # 2. Check React / Preact data-props
        for div in soup.select("div[data-props], div[data-react-props]"):
            props_str = div.get("data-props") or div.get("data-react-props")
            if props_str and ("activity" in props_str.lower() or "athlete" in props_str.lower()):
                try:
                    import json
                    parsed_props = json.loads(props_str)
                    extracted = self._parse_json_feed(parsed_props)
                    if extracted:
                        return extracted
                except Exception:
                    pass

        # 3. Select modern and legacy card containers
        activity_cards = soup.select(
            "[data-testid='web-feed-entry'], [id^='feed-entry-'], div.activity, div.entry-container, div.feed-entry"
        )
        if not activity_cards:
            activity_cards = soup.select("ul.feed li, div.recent-activities-list > div, table.activities-table tr")

        for card in activity_cards:
            try:
                # 1. Athlete Name
                name_elem = card.select_one("[data-testid='owners-name'], a.entry-athlete, a.athlete-name, .entry-header a")
                full_name = name_elem.get_text(strip=True) if name_elem else ""
                if not full_name:
                    continue

                first_name = to_title_case(full_name.split()[0])
                last_name = " ".join(full_name.split()[1:]) if len(full_name.split()) > 1 else ""

                # 2. Activity Title
                title_elem = card.select_one("[data-testid='activity_name'], a.entry-title, .activity-title, h3 a")
                title = title_elem.get_text(strip=True) if title_elem else "Workout"

                # 3. Activity Type from icon title
                activity_type = "Workout"
                icon_elem = card.select_one("[data-testid='activity-icon'] title, .app-icon, .icon-sport")
                if icon_elem:
                    activity_type = icon_elem.get_text(strip=True)
                else:
                    for known in ["Run", "Ride", "Swim", "Hike", "Walk", "Rowing", "Workout"]:
                        if known.lower() in title.lower():
                            activity_type = known
                            break

                # 4. Stats extraction (Distance, Pace, Time, Elevation)
                dist_km = 0.0
                duration_min = 0.0
                pace = 0.0
                elevation = 0.0

                stat_lis = card.select("ul li, .activity-stats .stat, .entry-stats .stat")
                for li in stat_lis:
                    text = li.get_text(" ", strip=True)
                    divs = li.find_all("div")
                    spans = li.find_all("span")

                    lbl = spans[0].get_text(strip=True).lower() if spans else ""
                    val = divs[-1].get_text(" ", strip=True).lower() if len(divs) >= 2 else (divs[0].get_text(" ", strip=True).lower() if divs else text.lower())

                    if "dist" in lbl or "distance" in text.lower():
                        dist_km = clean_number(val if "dist" in lbl else text)
                    elif "pace" in lbl or "pace" in text.lower():
                        p_val = val if "pace" in lbl else text
                        pace_match = re.search(r"(\d+):(\d{2})", p_val)
                        if pace_match:
                            pace = round(float(pace_match.group(1)) + float(pace_match.group(2)) / 60, 2)
                        else:
                            pace = clean_number(p_val)
                    elif "time" in lbl or "time" in text.lower():
                        duration_min = parse_duration_string(val if "time" in lbl else text)
                    elif "elev" in lbl or "elev" in text.lower():
                        elevation = clean_number(val if "elev" in lbl else text)

                if pace == 0.0 and dist_km > 0 and duration_min > 0:
                    pace = round(duration_min / dist_km, 2)
                elif duration_min == 0.0 and dist_km > 0 and pace > 0:
                    duration_min = round(dist_km * pace, 2)

                # 5. Date / Time
                time_elem = card.select_one("[data-testid='date_at_time'], time, .timestamp")
                date_str = parse_relative_date(time_elem.get_text(strip=True) if time_elem else "")
                start_ts, date_ymd = _parse_date_ts_and_ymd("", date_str)
                activity_year = int(date_ymd[:4]) if len(date_ymd) >= 4 and date_ymd[:4].isdigit() else None

                team = get_team(first_name, year=activity_year)
                eff_dist = get_effective_distance(
                    dist_km, activity_type, first_name, pace,
                    duration_min=duration_min, year=activity_year,
                )

                athlete_key = f"{first_name}_{last_name[0].upper()}." if last_name else first_name
                dist_meters = int(round(dist_km * 1000))
                duration_sec = int(round(duration_min * 60))
                unique_id = f"{athlete_key}_{dist_meters}_{duration_sec}_{title}".replace(" ", "_")

                activities.append({
                    "unique_id": unique_id,
                    "first_name": first_name,
                    "team": team,
                    "date": date_str,
                    "date_ymd": date_ymd,
                    "start_ts": start_ts,
                    "distance_km": dist_km,
                    "effective_distance_km": eff_dist,
                    "duration_min": duration_min,
                    "pace": pace,
                    "elevation": elevation,
                    "activity_type": activity_type,
                    "title": title
                })
            except Exception as e:
                logger.debug(f"Error parsing HTML card: {e}")

        return activities
