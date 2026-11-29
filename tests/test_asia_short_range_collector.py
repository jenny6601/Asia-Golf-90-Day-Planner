import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "collect_asia_short_range_sources.py"
SPEC = importlib.util.spec_from_file_location("asia_sources", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def fixture_courses():
    countries = ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"]
    rows = []
    for i in range(80):
        country = countries[i % len(countries)]
        rows.append({
            "id": f"course-{i}", "name": f"Representative {i}",
            "countryCode": country, "regionalRepresentative": True,
            "regionalSubregionId": f"{country}-REG-{i:02d}",
            "regionalClimatePoint": {"latitude": 20 + i / 100, "longitude": 110 + i / 100},
            "regionalClimateTimezone": "Asia/Tokyo",
        })
    return rows


def fixture_points():
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "courses.json"
        path.write_text(json.dumps(fixture_courses()), encoding="utf-8")
        return MODULE.load_representative_points(path)


class AsiaShortRangeCollectorTests(unittest.TestCase):
    def test_registry_requires_exactly_80_unique_points_and_eight_countries(self):
        points = fixture_points()
        self.assertEqual(len(points), 80)
        self.assertEqual(len({p["subregion_id"] for p in points}), 80)
        self.assertEqual({p["country_code"] for p in points}, {"JP","KR","CN","VN","TH","MY","SG","ID"})

    def test_registry_rejects_missing_representative_points(self):
        rows = fixture_courses()[:-1]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "courses.json"
            path.write_text(json.dumps(rows), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "exactly 80"):
                MODULE.load_representative_points(path)

    def test_registry_rejects_duplicate_subregion(self):
        rows = fixture_courses()
        rows[-1]["regionalSubregionId"] = rows[0]["regionalSubregionId"]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "courses.json"
            path.write_text(json.dumps(rows), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "duplicate"):
                MODULE.load_representative_points(path)

    def test_visual_crossing_normalizes_hourly_fields_and_timezone(self):
        point = fixture_points()[0]
        payload = {
            "timezone": "Asia/Tokyo", "resolvedAddress": "Japan",
            "days": [
                {"datetime": "2026-12-%02d" % day, "hours": [
                    {"datetime": "%02d:00:00" % hour, "temp": 22, "precip": 1.2, "precipprob": 40}
                    for hour in range(24)
                ]}
                for day in range(1, 8)
            ]
        }
        result = MODULE.fetch_visual_crossing(point, "secret", request=lambda url: payload)
        self.assertEqual(result["timezone"], "Asia/Tokyo")
        self.assertEqual(result["hour_count"], 168)
        self.assertEqual(result["days"][0]["hours"][0]["temperature_c"], 22)
        self.assertEqual(result["days"][0]["hours"][0]["precipitation_probability_pct"], 40)

    def test_foreca_uses_lon_lat_path_and_timezone(self):
        point = fixture_points()[0]
        seen = []
        def fake_request(url, headers=None):
            seen.append((url, headers))
            if "/hourly/" in url:
                return {"forecast": [{"temperature": 22} for _ in range(48)]}
            return {"forecast": [{"date": "2026-12-01"} for _ in range(7)]}
        result = MODULE.fetch_foreca(point, "secret", request=fake_request)
        self.assertEqual(result["hourly_count"], 48)
        self.assertIn("/110.02000,20.02000?", seen[0][0])
        self.assertIn("tz=Asia%2FTokyo", seen[0][0])
        self.assertEqual(seen[0][1]["Authorization"], "Bearer secret")

    def test_provider_collection_preserves_region_coverage(self):
        points = fixture_points()
        report = MODULE.collect(points, "test-provider", "secret",
                                lambda point, key: {"subregion_id": point["subregion_id"]})
        self.assertEqual(report["successful_regions"], 80)
        self.assertEqual(report["failed_regions"], 0)
        self.assertEqual(report["expected_regions"], 80)


if __name__ == "__main__":
    unittest.main()
