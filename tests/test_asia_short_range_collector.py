import importlib.util
from datetime import datetime, timezone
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
        self.assertEqual(result["provider_timezone"], "Asia/Tokyo")
        self.assertFalse(result["timezone_alias_normalized"])
        self.assertEqual(result["hour_count"], 168)
        self.assertEqual(result["days"][0]["hours"][0]["temperature_c"], 22)
        self.assertEqual(result["days"][0]["hours"][0]["precipitation_probability_pct"], 40)

    def test_timezone_aliases_normalize_only_when_utc_offsets_match(self):
        normalized, alias = MODULE.normalize_provider_timezone("Asia/Kuching", "Asia/Kuala_Lumpur", ["2026-12-01", "2027-01-01"])
        self.assertEqual(normalized, "Asia/Kuala_Lumpur")
        self.assertTrue(alias)
        normalized, alias = MODULE.normalize_provider_timezone("Asia/Bangkok", "Asia/Ho_Chi_Minh", ["2026-12-01", "2027-01-01"])
        self.assertEqual(normalized, "Asia/Ho_Chi_Minh")
        self.assertTrue(alias)
        normalized, alias = MODULE.normalize_provider_timezone("Asia/Tokyo", "Asia/Shanghai", ["2026-12-01", "2027-01-01"])
        self.assertEqual(normalized, "Asia/Tokyo")
        self.assertFalse(alias)

    def test_visual_crossing_canonicalizes_same_offset_timezone_alias(self):
        point = {**fixture_points()[0], "timezone": "Asia/Ho_Chi_Minh"}
        payload = {
            "timezone": "Asia/Bangkok", "resolvedAddress": "Northern Vietnam",
            "days": [
                {"datetime": "2026-12-%02d" % day, "hours": [
                    {"datetime": "%02d:00:00" % hour, "temp": 22}
                    for hour in range(24)
                ]}
                for day in range(1, 8)
            ]
        }
        result = MODULE.fetch_visual_crossing(point, "secret", request=lambda url: payload)
        self.assertEqual(result["timezone"], "Asia/Ho_Chi_Minh")
        self.assertEqual(result["provider_timezone"], "Asia/Bangkok")
        self.assertTrue(result["timezone_alias_normalized"])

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

    def test_open_meteo_normalizes_hourly_forecast_fields(self):
        point = fixture_points()[0]
        times = [f"2026-12-{1 + i // 24:02d}T{i % 24:02d}:00" for i in range(120)]
        payload = {
            "timezone": "Asia/Tokyo", "latitude": point["latitude"],
            "longitude": point["longitude"],
            "hourly": {
                "time": times,
                "temperature_2m": [21] * 120,
                "apparent_temperature": [20] * 120,
                "relative_humidity_2m": [65] * 120,
                "precipitation_probability": [30] * 120,
                "precipitation": [0.2] * 120,
                "wind_speed_10m": [8] * 120,
                "wind_gusts_10m": [12] * 120,
                "cloud_cover": [40] * 120,
                "weather_code": [2] * 120,
            },
        }
        result = MODULE.fetch_open_meteo(point, request=lambda url: payload)
        self.assertEqual(result["timezone"], "Asia/Tokyo")
        self.assertEqual(result["hour_count"], 120)
        self.assertEqual(result["hourly"][0]["time_local"], times[0][:16])
        self.assertEqual(result["hourly"][0]["temperature_c"], 21)
        self.assertEqual(result["hourly"][0]["precipitation_probability_pct"], 30)

    def test_provider_collection_preserves_region_coverage(self):
        points = fixture_points()
        report = MODULE.collect(points, "test-provider", "secret",
                                lambda point, key: {"subregion_id": point["subregion_id"]})
        self.assertEqual(report["successful_regions"], 80)
        self.assertEqual(report["failed_regions"], 0)
        self.assertEqual(report["expected_regions"], 80)

    def test_provider_collection_retries_only_failed_regions(self):
        points = fixture_points()
        attempts = {}
        def flaky(point, key):
            region_id = point["subregion_id"]
            attempts[region_id] = attempts.get(region_id, 0) + 1
            if region_id == points[0]["subregion_id"] and attempts[region_id] == 1:
                raise TimeoutError("transient handshake timeout")
            return {"subregion_id": region_id}
        report = MODULE.collect(points, "test-provider", "secret", flaky, max_workers=3, retry_rounds=1)
        self.assertEqual(report["successful_regions"], 80)
        self.assertEqual(report["failed_regions"], 0)
        self.assertEqual(attempts[points[0]["subregion_id"]], 2)
        self.assertEqual(attempts[points[1]["subregion_id"]], 1)


    def test_visual_crossing_retains_short_partial_horizon(self):
        point = fixture_points()[0]
        payload = {"timezone": point["timezone"], "days": [
            {"datetime": "2026-12-14", "hours": [
                {"datetime": "08:00:00", "temp": 19, "precip": 0.4},
                {"datetime": "09:00:00", "temp": 20, "precip": None},
            ]}
        ]}
        result = MODULE.fetch_visual_crossing(point, "secret", request=lambda url: payload)
        self.assertEqual(result["hour_count"], 2)
        self.assertEqual(result["coverage_status"], "partial")
        self.assertIsNone(result["days"][0]["hours"][1]["precipitation_mm"])

    def test_foreca_hourly_survives_daily_endpoint_failure(self):
        point = fixture_points()[0]
        def fake_request(url, headers=None):
            if "/daily/" in url:
                raise TimeoutError("daily endpoint timeout")
            return {"forecast": [{"time": "2026-12-14T08:00:00", "temperature": 20}]}
        result = MODULE.fetch_foreca(point, "secret", request=fake_request)
        self.assertEqual(result["hourly_count"], 1)
        self.assertEqual(result["daily_count"], 0)
        self.assertEqual(result["coverage_status"], "partial")
        self.assertIn("daily", result["endpoint_errors"])

    def test_open_meteo_retains_short_partial_hourly_response(self):
        point = fixture_points()[0]
        payload = {"timezone": point["timezone"], "hourly": {
            "time": ["2026-12-14T08:00", "2026-12-14T09:00"],
            "temperature_2m": [20, 21], "precipitation": [None, 0.2]
        }}
        result = MODULE.fetch_open_meteo(point, request=lambda url: payload)
        self.assertEqual(result["hour_count"], 2)
        self.assertEqual(result["coverage_status"], "partial")
        self.assertIsNone(result["hourly"][0]["precipitation_mm"])


    def test_weatherapi_normalizes_hourly_forecast(self):
        point = fixture_points()[0]
        payload = {"location": {"tz_id": point["timezone"]}, "forecast": {"forecastday": [
            {"hour": [{"time": "2026-12-14 08:00", "temp_c": 21, "feelslike_c": 20,
                       "precip_mm": 0.4, "chance_of_rain": 35, "humidity": 70,
                       "cloud": 50, "snow_cm": 0, "condition": {"code": 1003, "text": "Cloudy"}}]}
        ]}}
        result = MODULE.fetch_weatherapi(point, "secret", request=lambda url: payload)
        self.assertEqual(result["hour_count"], 1)
        self.assertEqual(result["hourly"][0]["precipitation_probability_pct"], 35)
        self.assertEqual(result["hourly"][0]["time_local"], "2026-12-14 08:00")

    def test_openweather_normalizes_three_hour_forecast_to_local_time(self):
        point = fixture_points()[0]
        epoch = datetime(2026, 12, 14, 0, 0, tzinfo=timezone.utc).timestamp()
        payload = {"list": [{"dt": epoch, "main": {"temp": 18, "feels_like": 17, "humidity": 65},
                             "pop": 0.4, "rain": {"3h": 0.8}, "clouds": {"all": 70},
                             "weather": [{"id": 500, "description": "light rain"}]}]}
        result = MODULE.fetch_openweather(point, "secret", request=lambda url: payload)
        self.assertEqual(result["native_interval_hours"], 3)
        self.assertEqual(result["hourly"][0]["precipitation_probability_pct"], 40)
        self.assertEqual(result["hourly"][0]["precipitation_mm"], 0.8)
        self.assertEqual(result["hourly"][0]["time_local"], "2026-12-14T09:00")

    def test_xweather_normalizes_iso_periods_and_snowfall(self):
        point = fixture_points()[0]
        payload = {"response": [{"profile": {"tz": point["timezone"]}, "periods": [
            {"dateTimeISO": "2026-12-14T08:00:00+09:00", "tempC": 10, "feelslikeC": 8,
             "pop": 60, "precipMM": 1.2, "humidity": 80, "sky": 90,
             "snowCM": 0.3, "weatherPrimary": "Snow"}
        ]}]}
        result = MODULE.fetch_xweather(point, {"client_id": "id", "client_secret": "secret"},
                                       request=lambda url: payload)
        self.assertEqual(result["hour_count"], 1)
        self.assertEqual(result["hourly"][0]["cloud_cover_pct"], 90)
        self.assertEqual(result["hourly"][0]["snowfall_cm"], 0.3)

    def test_world_weather_online_normalizes_hour_and_numeric_strings(self):
        point = fixture_points()[0]
        payload = {"data": {"weather": [{"date": "2026-12-14", "hourly": [
            {"time": "900", "tempC": "22", "FeelsLikeC": "21", "precipMM": "0.6",
             "chanceofrain": "45", "humidity": "75", "cloudcover": "80",
             "weatherCode": "116", "weatherDesc": [{"value": "Partly cloudy"}]}
        ]}]}}
        result = MODULE.fetch_world_weather_online(point, "secret", request=lambda url: payload)
        row = result["hourly"][0]
        self.assertEqual(row["time_local"], "2026-12-14T09:00")
        self.assertEqual(row["temperature_c"], 22.0)
        self.assertEqual(row["precipitation_probability_pct"], 45.0)


if __name__ == "__main__":
    unittest.main()
