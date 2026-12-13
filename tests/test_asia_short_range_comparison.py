import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "compare_asia_short_range_sources.py"
SPEC = importlib.util.spec_from_file_location("asia_comparison", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def source_doc(source, key, offset=0, timezone="Asia/Tokyo"):
    regions = {}
    for i in range(80):
        region_id = f"REG-{i:02d}"
        rows = [
            {"time_local": "2026-12-01T10:00", key: 20 + offset},
            {"time_local": "2026-12-01T11:00", key: 21 + offset},
        ]
        if source == "VISUAL_CROSSING":
            regions[region_id] = {
                "timezone": timezone,
                "days": [{"date_local": "2026-12-01", "hours": rows}],
            }
        else:
            # Foreca commonly returns a space between date and time.
            if source == "FORECA":
                rows = [{**row, "time": row.pop("time_local").replace("T", " ")} for row in rows]
            regions[region_id] = {"timezone": timezone, "hourly": rows}
    return {
        "expected_regions": 80, "successful_regions": 80,
        "failed_regions": 0, "generated_at": "2026-11-29T00:00:00Z",
        "regions": regions,
    }


class AsiaShortRangeComparisonTests(unittest.TestCase):
    def test_timestamp_normalization_does_not_shift_local_hour(self):
        self.assertEqual(MODULE.canonical_local_hour("2026-12-01 10:00:00"), "2026-12-01T10:00")
        self.assertEqual(MODULE.canonical_local_hour("2026-12-01T10:00+09:00"), "2026-12-01T10:00")
        self.assertIsNone(MODULE.canonical_local_hour(""))

    def test_three_provider_pairs_compare_only_common_local_hours(self):
        docs = {
            "VISUAL_CROSSING": source_doc("VISUAL_CROSSING", "temperature_c"),
            "FORECA": source_doc("FORECA", "temperature", offset=1),
            "OPEN_METEO": source_doc("OPEN_METEO", "temperature_c", offset=2),
        }
        result = MODULE.compare_pair("VISUAL_CROSSING", "FORECA", docs)
        self.assertEqual(result["regions_matched"], 80)
        self.assertEqual(result["regions_with_overlap"], 80)
        self.assertEqual(result["matched_hour_min"], 2)
        self.assertEqual(result["metrics"]["temperature_c"]["matched_hour_count"], 160)
        self.assertEqual(result["metrics"]["temperature_c"]["mae"], 1.0)

    def test_timezone_mismatch_is_not_compared(self):
        docs = {
            "VISUAL_CROSSING": source_doc("VISUAL_CROSSING", "temperature_c", timezone="Asia/Tokyo"),
            "FORECA": source_doc("FORECA", "temperature", timezone="Asia/Seoul"),
            "OPEN_METEO": source_doc("OPEN_METEO", "temperature_c"),
        }
        result = MODULE.compare_pair("VISUAL_CROSSING", "FORECA", docs)
        self.assertEqual(result["regions_with_overlap"], 0)
        self.assertEqual(result["regions_with_timezone_mismatch"], 80)
        self.assertIsNone(result["metrics"].get("temperature_c", {}).get("mae"))

    def test_missing_values_are_not_zero_filled(self):
        docs = {
            "VISUAL_CROSSING": source_doc("VISUAL_CROSSING", "temperature_c"),
            "FORECA": source_doc("FORECA", "temperature"),
            "OPEN_METEO": source_doc("OPEN_METEO", "temperature_c"),
        }
        first = docs["VISUAL_CROSSING"]["regions"]["REG-00"]["days"][0]["hours"][0]
        first["temperature_c"] = None
        result = MODULE.compare_pair("VISUAL_CROSSING", "FORECA", docs)
        self.assertEqual(result["metrics"]["temperature_c"]["matched_hour_count"], 159)

    def test_source_artifact_accepts_partial_regions_with_explicit_registry(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "source.json"
            doc = source_doc("OPEN_METEO", "temperature_c")
            doc["expected_region_ids"] = sorted(doc["regions"])
            doc["regions"].pop("REG-79")
            doc["successful_regions"] = 79
            doc["failed_regions"] = 1
            path.write_text(json.dumps(doc), encoding="utf-8")
            loaded = MODULE.load_source(path)
            self.assertEqual(len(loaded["regions"]), 79)
            self.assertEqual(loaded["failed_regions"], 1)

    def test_pair_comparison_keeps_regions_returned_by_only_one_source(self):
        docs = {
            "VISUAL_CROSSING": source_doc("VISUAL_CROSSING", "temperature_c"),
            "FORECA": source_doc("FORECA", "temperature"),
        }
        docs["VISUAL_CROSSING"]["regions"].pop("REG-79")
        result = MODULE.compare_pair("VISUAL_CROSSING", "FORECA", docs)
        self.assertEqual(result["regions_matched"], 80)
        missing = next(x for x in result["regions"] if x["subregion_id"] == "REG-79")
        self.assertEqual(missing["status"], "missing_left_region")


    def test_comparison_supports_all_six_independent_providers(self):
        self.assertEqual(len(MODULE.SOURCE_FILES), 7)
        self.assertEqual(len(MODULE.PAIRS), 21)
        docs = {
            "VISUAL_CROSSING": source_doc("VISUAL_CROSSING", "temperature_c"),
            "WEATHERAPI": source_doc("WEATHERAPI", "temperature_c", offset=3),
        }
        result = MODULE.compare_pair("VISUAL_CROSSING", "WEATHERAPI", docs)
        self.assertEqual(result["regions_with_overlap"], 80)
        self.assertEqual(result["metrics"]["temperature_c"]["mae"], 3.0)


if __name__ == "__main__":
    unittest.main()
