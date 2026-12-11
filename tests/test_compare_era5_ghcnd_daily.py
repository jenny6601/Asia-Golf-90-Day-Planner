import importlib.util
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("compare_era5_ghcnd_daily", ROOT / "scripts/compare_era5_ghcnd_daily.py")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def dly_line(year, month, element, values):
    # GHCN-Daily monthly fixed-width record: 31 x (value + MFLAG + QFLAG + SFLAG).
    chunks = []
    for day in range(1, 32):
        if day in values:
            value, mflag, qflag, sflag = values[day]
        else:
            value, mflag, qflag, sflag = -9999, " ", " ", " "
        chunks.append(f"{value:5d}{mflag}{qflag}{sflag}")
    return f"TESTSTATION{year:04d}{month:02d}{element}" + "".join(chunks)


class Era5GaugeValidationTests(unittest.TestCase):
    def test_parse_dly_converts_units_and_excludes_missing_or_flagged(self):
        text = "\n".join([
            dly_line(1991, 1, "PRCP", {1: (25, " ", " ", "0"), 2: (10, "T", " ", "0"), 3: (50, " ", "X", "0")}),
            dly_line(1991, 1, "TMAX", {1: (125, " ", " ", "0")}),
            dly_line(1991, 1, "TMIN", {1: (35, " ", " ", "0")}),
        ])
        rows = MODULE.parse_dly(text)
        self.assertEqual(rows["1991-01-01"]["PRCP"], 2.5)
        self.assertEqual(rows["1991-01-02"]["PRCP"], 0.0)
        self.assertNotIn("1991-01-03", rows)
        self.assertEqual(rows["1991-01-01"]["TMAX"], 12.5)
        self.assertEqual(rows["1991-01-01"]["TMIN"], 3.5)

    def test_wet_day_scores_and_amount_errors(self):
        pairs = [(0.0, 0.0), (2.0, 1.0), (3.0, 0.0), (0.0, 4.0)]
        scores = MODULE.contingency(pairs, 1.0)
        self.assertEqual((scores["hit"], scores["miss"], scores["falseAlarm"]), (1, 1, 1))
        self.assertEqual(scores["POD"], 0.5)
        self.assertEqual(scores["FAR"], 0.5)
        self.assertEqual(scores["CSI"], round(1/3, 4))
        amounts = MODULE.numeric_metrics(pairs)
        self.assertEqual(amounts["pairedDays"], 4)
        self.assertEqual(amounts["biasEra5MinusGaugeMm"], 0.0)

    def test_region_report_does_not_approve_station(self):
        station = {"stationId": "TEST", "stationName": "Gauge", "countryCode": "JP",
                   "distanceKm": 12, "qualityTier": "acceptable"}
        archive = {"daily": {"time": ["1991-01-01", "1991-01-02"],
                             "precipitationMm": [2.0, 0.0]}}
        gauge = {"1991-01-01": {"PRCP": 1.0}, "1991-01-02": {"PRCP": 0.0}}
        report = MODULE.compare_region("JP-TEST", station, archive, gauge, minimum_pairs=2)
        self.assertEqual(report["status"], "diagnostic-comparison-available")
        self.assertFalse(report["stationApproved"])
        self.assertFalse(report["weatherIngestionEnabled"])
        self.assertEqual(report["wetDayDetectionAt1mm"]["CSI"], 1.0)


if __name__ == "__main__":
    unittest.main()
