import io
import os
import tempfile
import unittest
from datetime import datetime
from unittest.mock import MagicMock, patch
from zoneinfo import ZoneInfo

import requests

from scraper import config as scraper_config
from scraper import main as scraper_main
from scraper.discord_notifier import DiscordNotifier, send_failure_alert
from scraper.route_map import render_route_map_png
from scraper.routes_etl import encode_polyline
from scraper.sheet_sync import SheetSync, SheetSyncError
from scraper.strava import (
    StravaAuthError,
    StravaClubScraper,
    StravaFetchError,
    format_date_mm_dd_yyyy,
    parse_relative_date,
)

NZ_TZ = ZoneInfo("Pacific/Auckland")


def _make_response(status_code=200, url="https://www.strava.com/clubs/1346373/feed", json_data=None, text="", json_error=None):
    resp = MagicMock()
    resp.status_code = status_code
    resp.url = url
    resp.text = text
    if json_error is not None:
        resp.json.side_effect = json_error
    else:
        resp.json.return_value = json_data if json_data is not None else {}
    return resp


class TestStravaDatesAndParsing(unittest.TestCase):
    def test_format_date_utc_evening_rolls_to_next_nz_day(self):
        # 2026-12-31 18:00 UTC == 2027-01-01 07:00 NZDT (+13)
        self.assertEqual(format_date_mm_dd_yyyy("2026-12-31T18:00:00Z"), "1/1/2027")
        # 2026-12-30 01:56 UTC == 2026-12-30 14:56 NZDT (+13)
        self.assertEqual(format_date_mm_dd_yyyy("2026-12-30T01:56:00Z"), "12/30/2026")
        # 2026-12-29 12:00 UTC == 2026-12-30 01:00 NZDT (+13)
        self.assertEqual(format_date_mm_dd_yyyy("2026-12-29T12:00:00Z"), "12/30/2026")

    def test_format_date_naive_preserved(self):
        self.assertEqual(format_date_mm_dd_yyyy("2026-12-31"), "12/31/2026")
        self.assertEqual(format_date_mm_dd_yyyy("2026-12-31T08:30:00"), "12/31/2026")

    def test_parse_relative_date_uses_nz_timezone(self):
        fixed_nz_now = datetime(2027, 1, 1, 6, 30, tzinfo=NZ_TZ)  # 2026-12-31 17:30 UTC
        with patch("scraper.strava.datetime") as mock_dt:
            mock_dt.now.return_value = fixed_nz_now
            mock_dt.strptime.side_effect = datetime.strptime
            self.assertEqual(parse_relative_date("Today at 6:00 AM"), "1/1/2027")
            self.assertEqual(parse_relative_date("Yesterday at 9:00 PM"), "12/31/2026")

    def test_parse_relative_date_dec_jan_rollover(self):
        fixed_nz_now = datetime(2027, 1, 1, 6, 30, tzinfo=NZ_TZ)  # 2026-12-31 17:30 UTC
        with patch("scraper.strava.datetime") as mock_dt:
            mock_dt.now.return_value = fixed_nz_now
            mock_dt.strptime.side_effect = datetime.strptime
            self.assertEqual(parse_relative_date("Dec 31 at 6:00 PM"), "12/31/2026")
            self.assertEqual(parse_relative_date("December 30 at 10:00 AM"), "12/30/2026")
            self.assertEqual(parse_relative_date("Jan 1 at 6:00 AM"), "1/1/2027")
            self.assertEqual(parse_relative_date("December 31, 2026 at 5:00 PM"), "12/31/2026")

    def test_season_config_year_aware_and_caps(self):
        # 2026 rules from seasons.json
        self.assertEqual(scraper_config.get_team("Srikar", year=2026), "Srikar")
        self.assertEqual(scraper_config.get_team("Ben", year=2026), "Ravi")
        self.assertEqual(scraper_config.get_multiplier("Run", "Srikar", 12.0, year=2026), 0.6)
        self.assertEqual(scraper_config.get_multiplier("Run", "Wilco", 12.0, year=2026), 1.0)
        self.assertEqual(scraper_config.get_multiplier("Hike", "Ben", 15.0, year=2026), 0.5)
        # Unknown future year falls back cleanly to latest configured season
        latest_year = max(scraper_config.SEASONS.keys())
        self.assertEqual(
            scraper_config.get_team("Srikar", year=2099),
            scraper_config.get_team("Srikar", year=latest_year),
        )
        self.assertEqual(
            scraper_config.get_multiplier("Hike", "Ben", 15.0, year=2099),
            scraper_config.get_multiplier("Hike", "Ben", 15.0, year=latest_year),
        )

        fake_2027 = {
            "year": 2027,
            "start": "2027-01-01",
            "end": "2027-12-31",
            "groupDistanceGoal": 10000,
            "teams": [
                {"id": "Ben", "members": ["Ben", "Wilco"]},
                {"id": "Trisan", "members": ["Trisan", "Srikar"]},
            ],
            "multipliers": {"Run": 1.0, "Hike": 0.75, "WeightTraining": 0.0},
            "timeBasedMultipliers": {"WeightTraining": 1.25},
            "paceRules": {
                "global": {
                    "Run": {"threshold": 9.0, "multiplier": 0.5, "maxEffortPerHour": 1.5}
                },
                "byAthlete": {},
            },
        }
        with patch.dict(scraper_config.SEASONS, {2027: fake_2027}, clear=False):
            self.assertEqual(scraper_config.get_team("Srikar", year=2027), "Trisan")
            self.assertEqual(scraper_config.get_team("Wilco", year=2027), "Ben")
            self.assertEqual(scraper_config.get_multiplier("Hike", "Ben", 15.0, year=2027), 0.75)
            # Slow tournament run: 24 km * 0.5 = 12.0, capped at 7 h * 1.5 = 10.5
            self.assertEqual(
                scraper_config.get_effective_distance(24.0, "Run", "Srikar", 17.5, duration_min=420.0, year=2027),
                10.5,
            )
            # Normal 5 km run (28 min, 5.6 min/km): unaffected
            self.assertEqual(
                scraper_config.get_effective_distance(5.0, "Run", "Trisan", 5.6, duration_min=28.0, year=2027),
                5.0,
            )
            # Time-based fallback for WeightTraining: 90 min = 1.5 h * 1.25 = 1.88
            self.assertEqual(
                scraper_config.get_effective_distance(0.0, "WeightTraining", "Srikar", 0.0, duration_min=90.0, year=2027),
                1.88,
            )

    def test_unique_id_stability_for_activity_and_group_activity(self):
        scraper = StravaClubScraper(session_cookie="dummy")
        data = {
            "entries": [
                {
                    "entity": "Activity",
                    "activity": {
                        "athlete": {"firstName": "Wilco", "athleteName": "Wilco Smith"},
                        "type": "Run",
                        "activityName": "Morning Run",
                        "id": "123",
                        "startDate": "2026-12-30T18:30:00Z",
                        "stats": [
                            {"key": "stat_one", "value": "10.0 km"},
                            {"key": "stat_one_subtitle", "value": "Distance"},
                            {"key": "stat_two", "value": "50m 0s"},
                            {"key": "stat_two_subtitle", "value": "Time"},
                        ],
                    },
                },
                {
                    "entity": "GroupActivity",
                    "rowData": {
                        "activities": [
                            {
                                "athlete_firstname": "Srikar",
                                "athlete_name": "Srikar Chenna",
                                "type": "Run",
                                "name": "Group Run",
                                "activity_id": "456",
                                "start_date": "2026-12-31T18:00:00Z",
                                "stats": [
                                    {"key": "stat_one", "value": "5.5 km"},
                                    {"key": "stat_one_subtitle", "value": "Distance"},
                                    {"key": "stat_two", "value": "33m 0s"},
                                    {"key": "stat_two_subtitle", "value": "Time"},
                                ],
                            }
                        ]
                    },
                },
            ]
        }
        parsed = scraper._parse_json_feed(data)
        self.assertEqual(len(parsed), 2)
        self.assertEqual(parsed[0]["unique_id"], "Wilco_S._10000_3000_Morning_Run")
        self.assertEqual(parsed[0]["date"], "12/31/2026")
        self.assertEqual(parsed[1]["unique_id"], "Srikar_C._5500_1980_Group_Run")
        self.assertEqual(parsed[1]["date"], "1/1/2027")


class TestStravaClubScraperErrors(unittest.TestCase):
    def test_missing_cookie_raises_auth_error(self):
        with patch.object(StravaClubScraper, "__init__", lambda self, club_id=None, session_cookie=None: setattr(self, "club_id", "1346373") or setattr(self, "session_cookie", "")):
            s = StravaClubScraper()
            with self.assertRaises(StravaAuthError):
                s.fetch_recent_activities()

    def test_login_redirect_raises_auth_error(self):
        s = StravaClubScraper(session_cookie="expired")
        s.session = MagicMock()
        s.session.get.return_value = _make_response(
            status_code=200,
            url="https://www.strava.com/login",
            text="<html>login</html>",
        )
        with self.assertRaises(StravaAuthError):
            s.fetch_recent_activities()

    def test_http_401_raises_auth_error(self):
        s = StravaClubScraper(session_cookie="expired")
        s.session = MagicMock()
        s.session.get.return_value = _make_response(status_code=401, url="https://www.strava.com/clubs/1346373/feed")
        with self.assertRaises(StravaAuthError):
            s.fetch_recent_activities()

    def test_http_403_across_candidates_raises_fetch_error_mentioning_403(self):
        s = StravaClubScraper(session_cookie="valid")
        s.session = MagicMock()
        s.session.get.return_value = _make_response(status_code=403, text="Forbidden")
        with self.assertRaises(StravaFetchError) as ctx:
            s.fetch_recent_activities()
        self.assertIn("403", str(ctx.exception))

    def test_empty_200_responses_raise_fetch_error(self):
        s = StravaClubScraper(session_cookie="valid")
        s.session = MagicMock()
        s.session.get.return_value = _make_response(status_code=200, json_data={"entries": []}, text="<html></html>")
        with self.assertRaises(StravaFetchError):
            s.fetch_recent_activities()

    @patch("scraper.strava.time.sleep")
    def test_transient_500_retries_and_succeeds(self, mock_sleep):
        s = StravaClubScraper(session_cookie="valid")
        s.session = MagicMock()
        good_json = {
            "entries": [
                {
                    "entity": "Activity",
                    "activity": {
                        "athlete": {"firstName": "Ben", "athleteName": "Ben Tang"},
                        "type": "Walk",
                        "activityName": "Lunch Walk",
                        "id": "1",
                        "startDate": "2026-12-30T01:00:00Z",
                        "stats": [
                            {"key": "stat_one", "value": "2.0 km"},
                            {"key": "stat_one_subtitle", "value": "Distance"},
                            {"key": "stat_two", "value": "20m"},
                            {"key": "stat_two_subtitle", "value": "Time"},
                        ],
                    },
                }
            ]
        }
        s.session.get.side_effect = [
            _make_response(status_code=503),
            _make_response(status_code=200, json_data=good_json),
        ]
        acts = s.fetch_recent_activities()
        self.assertEqual(len(acts), 1)
        mock_sleep.assert_called_once()


class TestSheetSync(unittest.TestCase):
    def test_get_existing_ids_webhook_success(self):
        sync = SheetSync(webhook_url="https://example.com/exec", secret_key="sec", csv_url="")
        with patch("scraper.sheet_sync.requests.get", return_value=_make_response(200, json_data={"success": True, "existingIds": ["id1", " id2 ", ""]})):
            self.assertEqual(sync.get_existing_ids(), {"id1", "id2"})

    def test_get_existing_ids_legitimate_empty_sheet(self):
        sync = SheetSync(webhook_url="https://example.com/exec", secret_key="sec", csv_url="https://example.com/sheet.csv")
        with patch("scraper.sheet_sync.requests.get", return_value=_make_response(200, json_data={"success": True, "existingIds": []})) as mock_get, \
             patch("scraper.sheet_sync.urllib.request.urlopen") as mock_csv:
            self.assertEqual(sync.get_existing_ids(), set())
            mock_get.assert_called_once()
            mock_csv.assert_not_called()

    def test_get_existing_ids_unauthorized_fails_fast(self):
        sync = SheetSync(webhook_url="https://example.com/exec", secret_key="wrong", csv_url="https://example.com/sheet.csv")
        with patch("scraper.sheet_sync.requests.get", return_value=_make_response(200, json_data={"success": False, "error": "Unauthorized: Invalid secret key"})) as mock_get, \
             patch("scraper.sheet_sync.urllib.request.urlopen") as mock_csv:
            with self.assertRaises(SheetSyncError) as ctx:
                sync.get_existing_ids()
            self.assertIn("Unauthorized", str(ctx.exception))
            mock_get.assert_called_once()
            mock_csv.assert_not_called()

    @patch("scraper.sheet_sync.time.sleep")
    def test_get_existing_ids_falls_back_to_csv(self, mock_sleep):
        sync = SheetSync(webhook_url="https://example.com/exec", secret_key="sec", csv_url="https://example.com/sheet.csv")
        csv_body = b"ID,Name\nid_a,Wilco\nid_b,Ben\n"
        fake_resp = MagicMock()
        fake_resp.__enter__.return_value = io.BytesIO(csv_body)
        fake_resp.__exit__.return_value = False
        with patch("scraper.sheet_sync.requests.get", side_effect=requests.ConnectionError("boom")), \
             patch("scraper.sheet_sync.urllib.request.urlopen", return_value=fake_resp):
            self.assertEqual(sync.get_existing_ids(), {"id_a", "id_b"})

    @patch("scraper.sheet_sync.time.sleep")
    def test_get_existing_ids_both_fail_raises(self, mock_sleep):
        sync = SheetSync(webhook_url="https://example.com/exec", secret_key="sec", csv_url="https://example.com/sheet.csv")
        with patch("scraper.sheet_sync.requests.get", side_effect=requests.ConnectionError("webhook down")), \
             patch("scraper.sheet_sync.urllib.request.urlopen", side_effect=OSError("csv down")):
            with self.assertRaises(SheetSyncError):
                sync.get_existing_ids()

    def test_append_activities_rejects_http_200_success_false(self):
        sync = SheetSync(webhook_url="https://example.com/exec", secret_key="sec")
        act = {
            "unique_id": "Wilco_S._5000_1500_Run",
            "first_name": "Wilco",
            "team": "Srikar",
            "date": "12/30/2026",
            "distance_km": 5.0,
            "effective_distance_km": 5.0,
            "duration_min": 25.0,
            "pace": 5.0,
            "elevation": 10.0,
            "activity_type": "Run",
        }
        with patch("scraper.sheet_sync.requests.post", return_value=_make_response(200, json_data={"success": False, "error": "Unauthorized: Invalid secret key"})):
            with self.assertRaises(SheetSyncError) as ctx:
                sync.append_activities([act])
            self.assertIn("Unauthorized", str(ctx.exception))


class TestMainOrchestration(unittest.TestCase):
    def _sample_activity(self, uid="Wilco_S._5000_1500_Run"):
        return {
            "unique_id": uid,
            "first_name": "Wilco",
            "team": "Srikar",
            "date": "12/30/2026",
            "distance_km": 5.0,
            "effective_distance_km": 5.0,
            "duration_min": 25.0,
            "pace": 5.0,
            "elevation": 10.0,
            "activity_type": "Run",
            "title": "Run",
        }

    def test_dry_run_skips_sheet_and_discord_and_writes_summary(self):
        with tempfile.TemporaryDirectory() as tmp:
            summary_path = os.path.join(tmp, "summary.md")
            with patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": summary_path}, clear=False), \
                 patch("scraper.main.SheetSync") as MockSync, \
                 patch("scraper.main.StravaClubScraper") as MockScraper, \
                 patch("scraper.main.DiscordNotifier") as MockDiscord:
                sync = MockSync.return_value
                sync.webhook_url = "https://example.com/exec"
                sync.get_existing_ids.return_value = set()
                MockScraper.return_value.fetch_recent_activities.return_value = [self._sample_activity()]

                res = scraper_main.run_scrape_cycle(session_cookie="ok", dry_run=True)

                self.assertEqual(res["exit_code"], scraper_main.EXIT_OK)
                sync.append_activities.assert_not_called()
                MockDiscord.return_value.send_activity_notifications.assert_not_called()
                with open(summary_path) as f:
                    content = f.read()
                self.assertIn("Dry Run", content)
                self.assertIn("Would Append", content)
                self.assertIn("Wilco", content)

    def test_github_actions_without_webhook_url_exits_2(self):
        with tempfile.TemporaryDirectory() as tmp:
            summary_path = os.path.join(tmp, "summary.md")
            with patch.dict(os.environ, {"GITHUB_ACTIONS": "true", "GITHUB_STEP_SUMMARY": summary_path}, clear=False), \
                 patch("scraper.main.SheetSync") as MockSync:
                MockSync.return_value.webhook_url = ""
                res = scraper_main.run_scrape_cycle(session_cookie="ok", dry_run=False)
                self.assertEqual(res["exit_code"], scraper_main.EXIT_AUTH_ERROR)
                with open(summary_path) as f:
                    self.assertIn("SHEET_WEBHOOK_URL", f.read())

    def test_auth_error_exits_2_and_writes_summary(self):
        with tempfile.TemporaryDirectory() as tmp:
            summary_path = os.path.join(tmp, "summary.md")
            with patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": summary_path}, clear=False), \
                 patch("scraper.main.SheetSync") as MockSync, \
                 patch("scraper.main.StravaClubScraper") as MockScraper:
                MockSync.return_value.webhook_url = "https://example.com/exec"
                MockSync.return_value.get_existing_ids.return_value = {"x"}
                MockScraper.return_value.fetch_recent_activities.side_effect = StravaAuthError("expired")
                res = scraper_main.run_scrape_cycle(session_cookie="bad", dry_run=True)
                self.assertEqual(res["exit_code"], scraper_main.EXIT_AUTH_ERROR)
                with open(summary_path) as f:
                    self.assertIn("AUTH_ERROR", f.read())

    def test_fetch_error_exits_1(self):
        with patch("scraper.main.SheetSync") as MockSync, \
             patch("scraper.main.StravaClubScraper") as MockScraper:
            MockSync.return_value.webhook_url = "https://example.com/exec"
            MockSync.return_value.get_existing_ids.return_value = {"x"}
            MockScraper.return_value.fetch_recent_activities.side_effect = StravaFetchError("HTTP 403")
            res = scraper_main.run_scrape_cycle(session_cookie="ok", dry_run=True)
            self.assertEqual(res["exit_code"], scraper_main.EXIT_ERROR)

    def test_main_sends_alert_webhook_only_on_failure(self):
        # Failure path sends alert to ALERT_WEBHOOK_URL and exits 2
        with patch("sys.argv", ["scraper/main.py", "--once", "--dry-run"]), \
             patch("scraper.main.ALERT_WEBHOOK_URL", "https://discord.com/api/webhooks/alert/tok"), \
             patch("scraper.main.run_scrape_cycle", return_value={
                 "status": "AUTH_ERROR", "exit_code": 2, "error_message": "bad cookie", "remediation": "refresh"
             }), \
             patch("scraper.main.send_failure_alert") as mock_alert:
            with self.assertRaises(SystemExit) as ctx:
                scraper_main.main()
            self.assertEqual(ctx.exception.code, 2)
            mock_alert.assert_called_once()
            self.assertEqual(mock_alert.call_args.args[0], "https://discord.com/api/webhooks/alert/tok")

        # Success path does not alert
        with patch("sys.argv", ["scraper/main.py", "--once", "--dry-run"]), \
             patch("scraper.main.ALERT_WEBHOOK_URL", "https://discord.com/api/webhooks/alert/tok"), \
             patch("scraper.main.run_scrape_cycle", return_value={"status": "OK", "exit_code": 0}), \
             patch("scraper.main.send_failure_alert") as mock_alert:
            scraper_main.main()
            mock_alert.assert_not_called()

    def test_send_failure_alert_noop_when_empty(self):
        with patch("scraper.discord_notifier.requests.post") as mock_post:
            self.assertFalse(send_failure_alert("", "title", "details"))
            mock_post.assert_not_called()


class TestDiscordEmbedsAndRouteMap(unittest.TestCase):
    def _sample_poly(self) -> str:
        return encode_polyline([
            (-36.9359, 174.9165),
            (-36.9351, 174.9178),
            (-36.9343, 174.9192),
        ])

    def test_render_route_map_png_with_tiles_and_offline_fallback(self):
        from PIL import Image

        tile_buf = io.BytesIO()
        Image.new("RGB", (256, 256), (30, 35, 45)).save(tile_buf, format="PNG")
        tile_resp = MagicMock(status_code=200, content=tile_buf.getvalue())

        with patch("scraper.route_map.requests.get", return_value=tile_resp):
            png_bytes = render_route_map_png(self._sample_poly(), "#3B82F6", width=640, height=260)
        self.assertIsNotNone(png_bytes)
        img = Image.open(io.BytesIO(png_bytes))
        self.assertEqual(img.size, (640, 260))

        # Offline fallback renders subtle grid cleanly
        with patch("scraper.route_map.requests.get", side_effect=requests.ConnectionError("offline")):
            fallback_png = render_route_map_png(self._sample_poly(), "#3B82F6", width=640, height=260)
        self.assertIsNotNone(fallback_png)
        img_fb = Image.open(io.BytesIO(fallback_png))
        self.assertEqual(img_fb.size, (640, 260))

        # Too few points returns None
        self.assertIsNone(render_route_map_png("", "#3B82F6"))

    def test_discord_embed_layout_and_sport_formatting(self):
        notifier = DiscordNotifier(webhook_url="https://discord.com/api/webhooks/fake/tok")

        run_act = {
            "first_name": "Tommy",
            "team": "Ravi",
            "activity_type": "Run",
            "title": "I believe in ravi part 2",
            "activity_id": "21529532589",
            "date": "12/31/2026",
            "date_ymd": "2026-12-31",
            "start_ts": 1798686401,
            "distance_km": 5.0,
            "effective_distance_km": 5.0,
            "duration_min": 42.2,
            "pace": 8.43,
            "elevation": 0.0,
        }
        run_embed = notifier._build_activity_embed(run_act)
        self.assertEqual(run_embed["color"], int("3B82F6", 16))
        self.assertEqual(run_embed["title"], "I believe in ravi part 2")
        self.assertEqual(run_embed["url"], "https://www.strava.com/activities/21529532589")
        self.assertEqual(run_embed["author"]["name"], "Team Ravi · Run")
        self.assertIn("/#replay/Tommy", run_embed["author"]["url"])
        self.assertNotIn("footer", run_embed)
        self.assertEqual(run_embed["timestamp"], "2026-12-31T03:06:41+00:00")
        field_map = {f["name"]: f["value"] for f in run_embed["fields"]}
        self.assertEqual(field_map["Distance"], "5.00 km")
        self.assertEqual(field_map["Effort"], "5.00")
        self.assertEqual(field_map["Duration"], "42:12")
        self.assertEqual(field_map["Pace"], "8:26/km")
        self.assertNotIn("Elevation", field_map)
        self.assertNotIn("Team", field_map)

        # Ride uses km/h Speed and keeps non-zero elevation
        ride_act = {
            **run_act,
            "activity_type": "Ride",
            "distance_km": 30.0,
            "effective_distance_km": 9.0,
            "duration_min": 60.0,
            "pace": 2.0,
            "elevation": 320.0,
        }
        ride_fields = {f["name"]: f["value"] for f in notifier._build_activity_embed(ride_act)["fields"]}
        self.assertEqual(ride_fields["Speed"], "30.0 km/h")
        self.assertEqual(ride_fields["Elevation"], "320 m")
        self.assertEqual(ride_fields["Effort"], "9.00")

        # Swim uses /100m Pace
        swim_act = {
            **run_act,
            "activity_type": "Swim",
            "distance_km": 1.0,
            "effective_distance_km": 4.0,
            "duration_min": 20.0,
            "pace": 20.0,
            "elevation": 0.0,
        }
        swim_fields = {f["name"]: f["value"] for f in notifier._build_activity_embed(swim_act)["fields"]}
        self.assertEqual(swim_fields["Pace"], "2:00/100m")
        self.assertEqual(swim_fields["Effort"], "4.00")

    def test_individual_2027_season_config_and_discord_embed(self):
        self.assertTrue(scraper_config.is_team_season(2026))
        self.assertFalse(scraper_config.is_team_season(2027))
        self.assertEqual(scraper_config.get_team("Tommy", year=2027), "Solo")
        self.assertEqual(scraper_config.get_multiplier("Hike", "Tommy", 12.0, year=2026), 0.5)
        self.assertEqual(scraper_config.get_multiplier("Hike", "Tommy", 12.0, year=2027), 0.75)

        notifier = DiscordNotifier(webhook_url="https://discord.com/api/webhooks/fake/tok")
        solo_act = {
            "first_name": "Tommy",
            "team": "Solo",
            "activity_type": "Run",
            "title": "New Year's jog",
            "activity_id": "22000000001",
            "date": "1/1/2027",
            "date_ymd": "2027-01-01",
            "start_ts": 1798761600,
            "distance_km": 5.0,
            "effective_distance_km": 5.0,
            "duration_min": 30.0,
            "pace": 6.0,
            "elevation": 0.0,
        }
        solo_embed = notifier._build_activity_embed(solo_act)
        self.assertEqual(solo_embed["author"]["name"], "Run")
        self.assertEqual(solo_embed["color"], 0x38BDF8)

        # 2026 remains team-labeled
        team_act = {
            **solo_act,
            "team": "Ravi",
            "date": "12/31/2026",
            "date_ymd": "2026-12-31",
        }
        team_embed = notifier._build_activity_embed(team_act)
        self.assertEqual(team_embed["author"]["name"], "Team Ravi · Run")

    def test_discord_sends_multipart_when_route_poly_present(self):
        notifier = DiscordNotifier(webhook_url="https://discord.com/api/webhooks/fake/tok")
        base_act = {
            "first_name": "Tommy",
            "team": "Ravi",
            "activity_type": "Run",
            "title": "Test Run",
            "activity_id": "123",
            "date": "12/31/2026",
            "date_ymd": "2026-12-31",
            "start_ts": 1798686401,
            "distance_km": 5.0,
            "effective_distance_km": 5.0,
            "duration_min": 42.2,
            "pace": 8.43,
            "elevation": 0.0,
        }

        with (
            patch("scraper.discord_notifier.render_route_map_png", return_value=b"\x89PNGfake"),
            patch("scraper.discord_notifier.requests.post", return_value=_make_response(204)) as mock_post,
        ):
            ok = notifier._send_single_notification({**base_act, "route_poly": self._sample_poly()})
        self.assertTrue(ok)
        self.assertIn("payload_json", mock_post.call_args.kwargs["data"])
        self.assertIn("files[0]", mock_post.call_args.kwargs["files"])
        self.assertIn("attachment://route.png", mock_post.call_args.kwargs["data"]["payload_json"])

        with patch("scraper.discord_notifier.requests.post", return_value=_make_response(204)) as mock_post:
            ok = notifier._send_single_notification(base_act)
        self.assertTrue(ok)
        self.assertIn("json", mock_post.call_args.kwargs)
        self.assertNotIn("files", mock_post.call_args.kwargs)


if __name__ == "__main__":
    unittest.main()
