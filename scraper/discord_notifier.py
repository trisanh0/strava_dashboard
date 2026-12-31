import json
import logging
import random
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import quote
import requests

from scraper.config import (
    DASHBOARD_URL,
    DISCORD_IDS,
    DISCORD_PHRASES,
    DISCORD_WEBHOOK_URL,
    format_duration,
    get_team_color_hex,
    get_team_color_int,
    get_team_label,
    is_team_season,
)
from scraper.route_map import render_route_map_png

logger = logging.getLogger(__name__)

_RIDE_TYPES = {"Ride", "VirtualRide", "EBikeRide"}


def _extract_activity_year(act: Dict[str, Any]) -> Optional[int]:
    ymd = str(act.get("date_ymd") or "")
    if len(ymd) >= 4 and ymd[:4].isdigit():
        return int(ymd[:4])
    raw_date = str(act.get("date") or "")
    if "/" in raw_date:
        tail = raw_date.rsplit("/", 1)[-1].strip()
        if len(tail) == 4 and tail.isdigit():
            return int(tail)
    return None


class DiscordNotifier:
    def __init__(self, webhook_url: str = ""):
        self.webhook_url = webhook_url or DISCORD_WEBHOOK_URL

    def send_activity_notifications(self, activities: List[Dict[str, Any]]) -> tuple[int, int]:
        """Sends rich Discord embeds with randomized phrases and athlete mentions.
        Returns (sent_count, failed_count).
        """
        if not self.webhook_url:
            logger.info("DISCORD_WEBHOOK_URL not set. Skipping Discord notifications.")
            return 0, 0

        # Filter out short walks (distance <= 1.0 km)
        qualifying = [
            act for act in activities
            if act["activity_type"] != "Walk" or act["distance_km"] > 1.0
        ]

        if not qualifying:
            logger.info("No qualifying activities for Discord notification.")
            return 0, 0

        logger.info(f"Sending Discord notifications for {len(qualifying)} qualifying activities...")

        sent = 0
        failed = 0
        for i, act in enumerate(qualifying):
            if i > 0:
                time.sleep(2.0)  # Rate limiting delay between messages

            if self._send_single_notification(act):
                sent += 1
            else:
                failed += 1

        return sent, failed

    def _build_activity_embed(self, act: Dict[str, Any]) -> Dict[str, Any]:
        first_name = act["first_name"]
        activity_type = act["activity_type"]
        dist = float(act.get("distance_km") or 0.0)
        eff_dist = float(act.get("effective_distance_km") or 0.0)
        duration = float(act.get("duration_min") or 0.0)
        pace = float(act.get("pace") or 0.0)
        elevation = float(act.get("elevation") or 0.0)
        team = str(act.get("team") or "Other")
        activity_id = str(act.get("activity_id") or "").strip()
        title = str(act.get("title") or activity_type).strip()[:256] or activity_type
        start_ts = int(act.get("start_ts") or 0)

        activity_year = _extract_activity_year(act)
        color_int = get_team_color_int(team, year=activity_year)
        team_label = get_team_label(team, year=activity_year)

        fields: List[Dict[str, Any]] = []
        if dist > 0:
            fields.append({"name": "Distance", "value": f"{dist:.2f} km", "inline": True})

        fields.append({"name": "Effort", "value": f"{eff_dist:.2f}", "inline": True})

        if duration > 0:
            fields.append({"name": "Duration", "value": format_duration(duration), "inline": True})

        if dist > 0 and duration > 0:
            if activity_type in _RIDE_TYPES:
                speed_kmh = dist / (duration / 60.0)
                fields.append({"name": "Speed", "value": f"{speed_kmh:.1f} km/h", "inline": True})
            elif activity_type == "Swim":
                pace_100m = duration / (dist * 10.0)
                fields.append({"name": "Pace", "value": f"{format_duration(pace_100m)}/100m", "inline": True})
            else:
                fields.append({"name": "Pace", "value": f"{format_duration(pace)}/km", "inline": True})

        if elevation > 0:
            fields.append({"name": "Elevation", "value": f"{elevation:.0f} m", "inline": True})

        if start_ts > 0:
            iso_timestamp = datetime.fromtimestamp(start_ts, tz=timezone.utc).isoformat()
        else:
            iso_timestamp = datetime.now(timezone.utc).isoformat()

        author_name = (
            f"{team_label} · {activity_type}"
            if is_team_season(activity_year)
            else activity_type
        )
        embed: Dict[str, Any] = {
            "color": color_int,
            "author": {
                "name": author_name,
                "url": f"{DASHBOARD_URL.rstrip('/')}/#replay/{quote(first_name)}",
            },
            "title": title,
            "fields": fields,
            "timestamp": iso_timestamp,
        }
        if activity_id.isdigit():
            embed["url"] = f"https://www.strava.com/activities/{activity_id}"

        return embed

    def _send_single_notification(self, act: Dict[str, Any]) -> bool:
        first_name = act["first_name"]
        activity_type = act["activity_type"]
        team = str(act.get("team") or "Other")
        activity_year = _extract_activity_year(act)
        color_hex = get_team_color_hex(team, year=activity_year, theme="dark")

        discord_id = DISCORD_IDS.get(first_name, "")
        mention = f"<@{discord_id}>" if discord_id else first_name

        phrase_template = random.choice(DISCORD_PHRASES)
        message_content = phrase_template.replace("{name}", mention).replace("{type}", activity_type)

        embed = self._build_activity_embed(act)
        route_poly = str(act.get("route_poly") or "").strip()
        map_png: Optional[bytes] = None
        if route_poly:
            map_png = render_route_map_png(route_poly, color_hex)
            if map_png:
                embed["image"] = {"url": "attachment://route.png"}

        payload = {
            "content": message_content,
            "embeds": [embed],
        }

        max_retries = 3
        for attempt in range(max_retries + 1):
            try:
                if map_png:
                    res = requests.post(
                        self.webhook_url,
                        data={"payload_json": json.dumps(payload)},
                        files={"files[0]": ("route.png", map_png, "image/png")},
                        timeout=15,
                    )
                else:
                    res = requests.post(self.webhook_url, json=payload, timeout=10)
                if 200 <= res.status_code < 300:
                    logger.info(f"Discord notification sent for {first_name} ({activity_type})")
                    return True
                elif res.status_code == 429:
                    retry_after = res.json().get("retry_after", 2.0)
                    wait_time = float(retry_after) + 0.5
                    logger.warning(f"Discord rate limited (429). Waiting {wait_time}s (Attempt {attempt+1}/{max_retries+1})")
                    time.sleep(wait_time)
                else:
                    logger.error(f"Discord webhook error: {res.status_code} - {res.text}")
                    break
            except Exception as e:
                logger.error(f"Error sending Discord webhook: {e}")
                time.sleep(2.0 * (attempt + 1))

        return False


def send_failure_alert(alert_webhook_url: str, title: str, details: str, run_url: str = "") -> bool:
    """Sends a failure alert embed to a dedicated operational Discord webhook.
    No-ops and returns False if alert_webhook_url is empty.
    """
    if not alert_webhook_url:
        return False

    embed: Dict[str, Any] = {
        "title": title[:256],
        "description": details[:4000],
        "color": 15158332,  # Red
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
    if run_url:
        embed["url"] = run_url
        embed["fields"] = [{"name": "Workflow Run", "value": f"[View logs]({run_url})", "inline": False}]

    try:
        res = requests.post(alert_webhook_url, json={"embeds": [embed]}, timeout=10)
        if 200 <= res.status_code < 300:
            logger.info("Sent scraper failure alert to ALERT_WEBHOOK_URL.")
            return True
        logger.error(f"Failed to send failure alert: HTTP {res.status_code} - {res.text}")
    except Exception as e:
        logger.error(f"Error sending failure alert: {e}")
    return False
