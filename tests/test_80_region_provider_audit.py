import unittest
from pathlib import Path

from scripts.collect_asia_short_range_sources import load_representative_points
from scripts.compare_asia_short_range_sources import canonical_local_hour, hourly_map


ROOT = Path(__file__).resolve().parents[1]


class UnifiedProviderAuditTests(unittest.TestCase):
    def test_canonical_directory_has_80_points_and_eight_countries(self):
        points = load_representative_points(ROOT / "config/global/weather-subregions.json")
        self.assertEqual(len(points), 80)
        self.assertEqual({p["country_code"] for p in points}, {"JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"})
        self.assertTrue(all(p["timezone"] for p in points))

    def test_local_daytime_window_is_06_inclusive_18_exclusive(self):
        self.assertIsNone(canonical_local_hour("2026-12-01T05:00"))
        self.assertEqual(canonical_local_hour("2026-12-01T06:00"), "2026-12-01T06:00")
        self.assertEqual(canonical_local_hour("2026-12-01T17:00"), "2026-12-01T17:00")
        self.assertIsNone(canonical_local_hour("2026-12-01T18:00"))

    def test_visual_crossing_and_foreca_use_exact_local_timestamps(self):
        vc = {"days": [{"hours": [
            {"time_local": "2026-12-01T05:00", "temperature_c": 1},
            {"time_local": "2026-12-01T06:00", "temperature_c": 2},
            {"time_local": "2026-12-01T18:00", "temperature_c": 3},
        ]}]}
        foreca = {"hourly": [
            {"time": "2026-12-01T06:00", "temperature": 2},
            {"time": "2026-12-01T09:00", "temperature": 4},
        ]}
        self.assertEqual(list(hourly_map(vc, "VISUAL_CROSSING")), ["2026-12-01T06:00"])
        self.assertEqual(list(hourly_map(foreca, "FORECA")), ["2026-12-01T06:00", "2026-12-01T09:00"])


if __name__ == "__main__":
    unittest.main()
