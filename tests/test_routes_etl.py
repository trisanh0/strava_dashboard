import math
import unittest

from scraper.backfill_routes import parse_club_members
from scraper.routes_etl import (
    compute_bbox,
    decode_polyline,
    encode_polyline,
    process_activity_stream,
    rdp_simplify,
    unescape_js_str,
)


class TestRoutesEtl(unittest.TestCase):
    def test_unescape_js_str(self):
        raw = r'hello\nworld\'quote\"dbl\/slash\u003ctag\u003e'
        self.assertEqual(unescape_js_str(raw), 'hello\nworld\'quote"dbl/slash<tag>')

    def test_rdp_straight_line_collapses(self):
        pts = [(-36.9300 + i * 0.0001, 174.9100) for i in range(50)]
        simplified = rdp_simplify(pts, epsilon_m=3.0)
        self.assertEqual(len(simplified), 2)
        self.assertEqual(simplified[0], pts[0])
        self.assertEqual(simplified[-1], pts[-1])

    def test_rdp_preserves_right_angle(self):
        pts = [(-36.9300, 174.9100), (-36.9300, 174.9110), (-36.9310, 174.9110)]
        simplified = rdp_simplify(pts, epsilon_m=3.0)
        self.assertEqual(simplified, pts)

    def test_rdp_preserves_tight_5m_bend_at_3m(self):
        # 5 meters east offset in Dannemora (~-36.93 lat)
        lat = -36.93
        lon_offset = 5.0 / (111320.0 * math.cos(math.radians(lat)))
        pts = [
            (lat, 174.9100),
            (lat + 0.0005, 174.9100 + lon_offset),
            (lat + 0.0010, 174.9100),
        ]
        simplified = rdp_simplify(pts, epsilon_m=3.0)
        self.assertEqual(len(simplified), 3)

    def test_rdp_iterative_handles_15000_points(self):
        pts = [
            (-36.93 + i * 0.00001, 174.91 + math.sin(i / 50.0) * 0.0002)
            for i in range(15000)
        ]
        simplified = rdp_simplify(pts, epsilon_m=3.0)
        self.assertGreater(len(simplified), 2)
        self.assertLess(len(simplified), len(pts))
        self.assertEqual(simplified[0], pts[0])
        self.assertEqual(simplified[-1], pts[-1])

    def test_polyline_google_test_vector(self):
        expected_pts = [(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)]
        encoded = "_p~iF~ps|U_ulLnnqC_mqNvxq`@"
        self.assertEqual(encode_polyline(expected_pts), encoded)
        decoded = decode_polyline(encoded)
        for (la1, lo1), (la2, lo2) in zip(expected_pts, decoded):
            self.assertAlmostEqual(la1, la2, places=5)
            self.assertAlmostEqual(lo1, lo2, places=5)

    def test_polyline_round_trip_nz_and_sydney(self):
        pts = [(-36.8485, 174.7633), (-36.93123, 174.91234), (-33.8688, 151.2093)]
        decoded = decode_polyline(encode_polyline(pts))
        for (la1, lo1), (la2, lo2) in zip(pts, decoded):
            self.assertLessEqual(abs(la1 - la2), 1e-5)
            self.assertLessEqual(abs(lo1 - lo2), 1e-5)

    def test_compute_bbox_order(self):
        pts = [(-36.90, 174.92), (-36.95, 174.88), (-36.92, 174.90)]
        self.assertEqual(compute_bbox(pts), [174.88, -36.95, 174.92, -36.9])

    def test_process_activity_stream_schema_and_invalid(self):
        meta = {
            "id": "12345",
            "name": "Wilco",
            "team": "Srikar",
            "type": "Run",
            "title": "Evening Run",
            "dateStr": "2026-12-01",
            "startTs": 1796083200,
            "distanceKm": 5.0,
            "effort": 5.0,
        }
        self.assertIsNone(process_activity_stream(meta, []))
        self.assertIsNone(process_activity_stream(meta, [[-36.9, 174.9]]))

        pts = [[-36.93, 174.91], [-36.93, 174.91], [-36.931, 174.912]]
        route = process_activity_stream(meta, pts, epsilon_m=3.0)
        self.assertIsNotNone(route)
        self.assertEqual(route["id"], "12345")
        self.assertEqual(route["rawPts"], 2)
        self.assertEqual(route["pts"], 2)
        self.assertEqual(route["bbox"], [174.91, -36.931, 174.912, -36.93])
        self.assertIsInstance(route["poly"], str)
        self.assertTrue(route["poly"])

    def test_parse_club_members_ignores_nav_links(self):
        html = """
        <html><body>
          <nav>
            <a href="/athletes/158341444/training/log">Training Log</a>
            <a href="/athletes/158341444">My Profile</a>
          </nav>
          <table>
            <tr class="membersTables_row__w1olo">
              <td class="TD_td__Mkn3f membersTables_athleteColumn__TWyVv">
                <div><a href="/athletes/158341444">Trisan Huynh</a></div>
              </td>
            </tr>
            <tr class="membersTables_row__w1olo">
              <td class="TD_td__Mkn3f membersTables_athleteColumn__TWyVv">
                <div><a href="/athletes/98441290">Wilco Ng</a></div>
              </td>
            </tr>
          </table>
        </body></html>
        """
        members = parse_club_members(html)
        self.assertEqual(
            members,
            [
                {"athlete_id": "158341444", "full_name": "Trisan Huynh", "name": "Trisan"},
                {"athlete_id": "98441290", "full_name": "Wilco Ng", "name": "Wilco"},
            ],
        )


if __name__ == "__main__":
    unittest.main()
