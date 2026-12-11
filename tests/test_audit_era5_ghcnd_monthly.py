import tempfile
import unittest
from pathlib import Path
from scripts.audit_era5_ghcnd_monthly import parse_prcp, metric, expected_month_days


def dly_line(station, year, month, cells):
    return station.ljust(11) + f"{year:04d}{month:02d}" + "PRCP" + " ".join([""]*0) + "".join(cells)


class Stage4DTests(unittest.TestCase):
    def test_month_days(self):
        self.assertEqual(expected_month_days(2000, 2), 29)
        self.assertEqual(expected_month_days(2001, 2), 28)

    def test_metrics_and_empty(self):
        result = metric([(0.0, 0.0), (2.0, 2.0), (0.0, 3.0), (4.0, 0.0)])
        self.assertEqual(result["pairedDays"], 4)
        self.assertEqual(result["POD"], 0.5)
        self.assertAlmostEqual(result["FAR"], 0.5)
        self.assertAlmostEqual(result["CSI"], 1/3)
        self.assertEqual(metric([])["status"], "no-overlap")

    def test_dly_quality_missing_and_trace(self):
        station = "JA000047936"
        # Each daily cell is value(5), M, Q, S. Trace is valid zero; Q flag excluded.
        cells = ["00000T 0", "00020  0", "-9999  0", "00030  0"]
        line = station + "199101PRCP" + "".join(cells)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "station.dly"
            path.write_text(line, encoding="ascii")
            values, counts = parse_prcp(path, station)
        self.assertEqual(values["1991-01-01"], 0.0)
        self.assertEqual(values["1991-01-02"], 2.0)
        self.assertEqual(values["1991-01-04"], 3.0)
        self.assertEqual(counts["traceDays"], 1)
        self.assertEqual(counts["missingDays"], 1)
        self.assertEqual(counts["validDays"], 3)


if __name__ == "__main__":
    unittest.main()
