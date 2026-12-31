"""Unit tests for GPS route sync, bulk uploader helpers, and non-blocking scraper integration."""

import unittest
from unittest.mock import MagicMock, patch

import requests

from scraper import main as scraper_main
from scraper.routes_sync import fetch_activity_route, sync_new_activity_routes, upload_routes
from scraper.strava import StravaClubScraper


def _mock_response(status_code=200, json_data=None, text=""):
    res = MagicMock()
    res.status_code = status_code
    res.text = text
    if json_data is None:
        res.json.side_effect = ValueError("No JSON")
    else:
        res.json.return_value = json_data
    return res


class RoutesSyncTests(unittest.TestCase):
    def test_upload_routes_chunks_and_auth_header(self):
        routes = [
            {
                "id": str(i),
                "name": "Trisan",
                "team": "Srikar",
                "type": "Run",
                "title": "Run",
                "dateStr": "2026-12-30",
                "startTs": 1798620000,
                "distanceKm": 5.0,
                "effort": 5.0,
                "poly": "abc",
            }
            for i in range(5)
        ]

        with patch("scraper.routes_sync.requests.post") as mock_post:
            mock_post.side_effect = [
                _mock_response(200, {"ok": True, "upserted": 2}),
                _mock_response(200, {"ok": True, "upserted": 2}),
                _mock_response(200, {"ok": True, "upserted": 1}),
            ]
            res = upload_routes(routes, "https://example.com/api/routes/ingest", "secret-tok", batch_size=2)

        self.assertEqual(res["uploaded"], 5)
        self.assertEqual(res["batches"], 3)
        self.assertEqual(res["errors"], [])
        self.assertEqual(mock_post.call_count, 3)
        for call in mock_post.call_args_list:
            self.assertEqual(call.kwargs["headers"]["Authorization"], "Bearer secret-tok")

    def test_upload_routes_retries_500_and_reports_401(self):
        route = {
            "id": "101",
            "name": "Trisan",
            "dateStr": "2026-12-30",
            "poly": "abc",
        }
        with patch("scraper.routes_sync.time.sleep"), patch("scraper.routes_sync.requests.post") as mock_post:
            mock_post.side_effect = [
                _mock_response(500, text="boom"),
                _mock_response(200, {"ok": True, "upserted": 1}),
            ]
            ok_res = upload_routes([route], "https://example.com/api/routes/ingest", "tok")
        self.assertEqual(ok_res["uploaded"], 1)
        self.assertEqual(ok_res["errors"], [])
        self.assertEqual(mock_post.call_count, 2)

        with patch("scraper.routes_sync.requests.post", return_value=_mock_response(401, text="Unauthorized")):
            err_res = upload_routes([route], "https://example.com/api/routes/ingest", "bad")
        self.assertEqual(err_res["uploaded"], 0)
        self.assertEqual(len(err_res["errors"]), 1)
        self.assertIn("HTTP 401", err_res["errors"][0])

    def test_fetch_activity_route_success_and_skips(self):
        scraper = MagicMock()
        act = {
            "activity_id": "123456789",
            "first_name": "Trisan",
            "team": "Srikar",
            "activity_type": "Run",
            "title": "Evening Run",
            "date": "12/30/2026",
            "date_ymd": "2026-12-30",
            "start_ts": 1798620000,
            "distance_km": 3.01,
            "effective_distance_km": 3.01,
        }

        # Valid GPS stream
        scraper.session.get.return_value = _mock_response(
            200,
            {"latlng": [[-36.95, 174.90], [-36.951, 174.902], [-36.952, 174.904]]},
        )
        route = fetch_activity_route(scraper, act)
        self.assertIsNotNone(route)
        self.assertEqual(route["id"], "123456789")
        self.assertEqual(route["dateStr"], "2026-12-30")
        self.assertEqual(route["epsilonM"], 3.0)
        self.assertTrue(len(route["poly"]) > 0)

        # Missing / non-numeric ID
        self.assertIsNone(fetch_activity_route(scraper, {**act, "activity_id": ""}))
        self.assertIsNone(fetch_activity_route(scraper, {**act, "activity_id": "not-an-id"}))

        # 404 / 403 / indoor no-GPS
        for resp in [
            _mock_response(404),
            _mock_response(403),
            _mock_response(200, {"latlng": []}),
        ]:
            scraper.session.get.return_value = resp
            self.assertIsNone(fetch_activity_route(scraper, act))

        # Network error
        scraper.session.get.side_effect = requests.RequestException("timeout")
        self.assertIsNone(fetch_activity_route(scraper, act))

    def test_parse_json_feed_preserves_unique_id_and_adds_nz_date_ymd(self):
        scraper = StravaClubScraper(club_id="1346373", session_cookie="fake")
        payload = {
            "entries": [
                {
                    "entity": "Activity",
                    "activity": {
                        "id": 999888777,
                        "athlete": {"firstName": "Trisan", "athleteName": "Trisan Huynh"},
                        "type": "Run",
                        "activityName": "Morning Run",
                        # 2026-12-30T19:00:00Z == 2026-12-31T08:00:00+13:00 in Pacific/Auckland
                        "startDate": "2026-12-30T19:00:00Z",
                        "stats": [
                            {"key": "stat_one", "value": "5.00 km"},
                            {"key": "stat_one_subtitle", "value": "Distance"},
                            {"key": "stat_two", "value": "25m 00s"},
                            {"key": "stat_two_subtitle", "value": "Time"},
                        ],
                    },
                }
            ]
        }
        parsed = scraper._parse_json_feed(payload)
        self.assertEqual(len(parsed), 1)
        act = parsed[0]
        self.assertEqual(act["activity_id"], "999888777")
        self.assertEqual(act["date"], "12/31/2026")
        self.assertEqual(act["date_ymd"], "2026-12-31")
        self.assertGreater(act["start_ts"], 0)
        self.assertEqual(act["unique_id"], "Trisan_H._5000_1500_Morning_Run")

    def test_run_scrape_cycle_route_sync_is_non_blocking_and_uses_added_ids(self):
        act1 = {
            "unique_id": "Trisan_1000_300_Run_1",
            "first_name": "Trisan",
            "team": "Srikar",
            "date": "12/31/2026",
            "date_ymd": "2026-12-31",
            "start_ts": 1798700000,
            "distance_km": 1.0,
            "effective_distance_km": 1.0,
            "duration_min": 5.0,
            "pace": 5.0,
            "elevation": 10.0,
            "activity_type": "Run",
            "title": "Run 1",
            "activity_id": "111",
        }
        act2 = {**act1, "unique_id": "Trisan_2000_600_Run_2", "title": "Run 2", "activity_id": "222"}

        mock_sheet = MagicMock()
        mock_sheet.webhook_url = "https://script.google.com/macros/s/fake/exec"
        mock_sheet.get_existing_ids.return_value = []
        mock_sheet.append_activities.return_value = (1, ["Trisan_1000_300_Run_1"])

        mock_scraper = MagicMock()
        mock_scraper.fetch_recent_activities.return_value = [act1, act2]

        mock_discord = MagicMock()
        mock_discord.send_activity_notifications.return_value = (1, 0)

        with (
            patch.object(scraper_main, "SheetSync", return_value=mock_sheet),
            patch.object(scraper_main, "StravaClubScraper", return_value=mock_scraper),
            patch.object(scraper_main, "DiscordNotifier", return_value=mock_discord),
            patch.object(scraper_main, "ROUTES_INGEST_URL", "https://example.com/api/routes/ingest"),
            patch.object(scraper_main, "ROUTES_INGEST_TOKEN", "secret-tok"),
            patch.object(scraper_main, "sync_new_activity_routes", side_effect=RuntimeError("D1 down")) as mock_sync,
        ):
            res = scraper_main.run_scrape_cycle(session_cookie="cookie", dry_run=False)

        self.assertEqual(res["exit_code"], scraper_main.EXIT_OK)
        self.assertEqual(res["added_count"], 1)
        self.assertEqual(res["routes_failed"], 1)
        synced_acts = mock_sync.call_args.args[1]
        self.assertEqual([a["activity_id"] for a in synced_acts], ["111"])

    def test_sync_new_activity_routes_skips_upload_when_none_fetched(self):
        with (
            patch("scraper.routes_sync.fetch_activity_route", return_value=None),
            patch("scraper.routes_sync.upload_routes") as mock_upload,
        ):
            res = sync_new_activity_routes(
                MagicMock(),
                [{"activity_id": "1"}],
                "https://example.com/api/routes/ingest",
                "tok",
                delay_sec=0,
            )
        self.assertEqual(res["attempted"], 1)
        self.assertEqual(res["skipped"], 1)
        self.assertEqual(res["uploaded"], 0)
        mock_upload.assert_not_called()


if __name__ == "__main__":
    unittest.main()
