import unittest
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.collect_asia_short_range_sources import load_representative_points, collect
from scripts.compare_asia_short_range_sources import canonical_local_hour, timestamp_map, build_foreca_daytime_precipitation, compare_pair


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
        foreca = {"three_hourly": [
            {"time": "2026-12-01T06:00", "temperature": 2},
            {"time": "2026-12-01T09:00", "temperature": 4},
        ]}
        self.assertEqual(list(timestamp_map(vc, "VISUAL_CROSSING")), ["2026-12-01T06:00"])
        self.assertEqual(list(timestamp_map(foreca, "FORECA")), ["2026-12-01T06:00", "2026-12-01T09:00"])

    def test_foreca_three_hour_rain_uses_end_times_and_requires_all_four_periods(self):
        doc = {"provider": "Foreca", "generated_at": "2026-12-01T00:00:00Z", "regions": {
            "JP-TEST": {"timezone": "Asia/Tokyo", "three_hourly": [
                {"time": "2026-12-01T09:00+09:00", "precipAccum": 0.1, "precipProb": 10},
                {"time": "2026-12-01T12:00+09:00", "precipAccum": 0.2, "precipProb": 30},
                {"time": "2026-12-01T15:00+09:00", "precipAccum": 0.3, "precipProb": 60},
                {"time": "2026-12-01T18:00+09:00", "precipAccum": 0.4, "precipProb": 90},
            ]},
            "KR-TEST": {"timezone": "Asia/Seoul", "three_hourly": [
                {"time": "2026-12-01T09:00+09:00", "precipAccum": 0.1, "precipProb": 10},
                {"time": "2026-12-01T12:00+09:00", "precipAccum": 0.2, "precipProb": 30},
                {"time": "2026-12-01T15:00+09:00", "precipAccum": 0.3, "precipProb": 60},
            ]},
        }}
        result = build_foreca_daytime_precipitation(doc)
        jp = result["regions"]["JP-TEST"]["days"][0]
        kr = result["regions"]["KR-TEST"]["days"][0]
        self.assertEqual(jp["interval_end_times"], ["09:00", "12:00", "15:00", "18:00"])
        self.assertTrue(jp["exact_daytime_coverage"])
        self.assertEqual(jp["daytime_rainfall_mm"], 1.0)
        self.assertEqual(jp["daytime_three_hour_probability_reference_pct"], 90)
        self.assertEqual(kr["status"], "interval_reference_only")
        self.assertIsNone(kr["daytime_rainfall_mm"])
        self.assertEqual(kr["daytime_three_hour_probability_reference_pct"], 60)

    def test_provider_failures_are_summarized_without_leaking_exception_text(self):
        points = [{"subregion_id": "JP-TEST"}]
        def failing_fetch(point, api_key):
            raise RuntimeError("request failed with secret-token-in-url")
        result = collect(points, "test", "secret-token", failing_fetch)
        self.assertEqual(result["successful_regions"], 0)
        self.assertEqual(result["failed_regions"], 1)
        self.assertEqual(result["errors"][0]["error_type"], "RuntimeError")
        self.assertNotIn("secret-token", str(result))

    def test_provider_agreement_counts_exact_shared_timestamps_not_hours(self):
        vc = {"regions": {"JP-TEST": {"timezone": "Asia/Tokyo", "days": [{"hours": [
            {"time_local": "2026-12-01T06:00", "temperature_c": 10, "feels_like_c": 9, "humidity_pct": 50, "wind_speed_kmh": 3, "wind_gust_kmh": 5},
            {"time_local": "2026-12-01T09:00", "temperature_c": 12, "feels_like_c": 11, "humidity_pct": 48, "wind_speed_kmh": 4, "wind_gust_kmh": 6},
            {"time_local": "2026-12-01T18:00", "temperature_c": 15, "feels_like_c": 14, "humidity_pct": 45, "wind_speed_kmh": 4, "wind_gust_kmh": 6},
        ]}]}}}
        foreca = {"regions": {"JP-TEST": {"timezone": "Asia/Tokyo", "three_hourly": [
            {"time": "2026-12-01T06:00+09:00", "temperature": 10, "feelsLikeTemp": 9, "relHumidity": 50, "windSpeed": 3, "windGust": 5},
            {"time": "2026-12-01T09:00+09:00", "temperature": 13, "feelsLikeTemp": 12, "relHumidity": 48, "windSpeed": 4, "windGust": 6},
        ]}}}
        report = compare_pair("VISUAL_CROSSING", "FORECA", {"VISUAL_CROSSING": vc, "FORECA": foreca})
        region = report["regions"][0]
        self.assertEqual(region["matched_timestamps"], 2)
        self.assertNotIn("matched_hours", region)
        self.assertEqual(report["metrics"]["temperature_c"]["matched_timestamp_count"], 2)


if __name__ == "__main__":
    unittest.main()
