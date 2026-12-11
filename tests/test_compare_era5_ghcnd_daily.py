import tempfile
import unittest
from pathlib import Path
from scripts.compare_era5_ghcnd_daily import parse_dly, scores


class CompareEra5GhcnDailyTests(unittest.TestCase):
    def test_scores_detect_wet_days(self):
        result = scores([(0.0, 0.0), (2.0, 3.0), (4.0, 0.0), (0.0, 2.0)])
        self.assertEqual(result["pairedDays"], 4)
        self.assertAlmostEqual(result["POD"], 0.5)
        self.assertAlmostEqual(result["FAR"], 0.5)
        self.assertAlmostEqual(result["CSI"], 1 / 3)
        self.assertAlmostEqual(result["meanBiasMm"], -0.25)

    def test_no_overlap_is_explicit(self):
        self.assertEqual(scores([])["status"], "no-overlap")

    def test_dly_parser_excludes_missing_and_quality_flagged(self):
        # One PRCP row: 1.2 mm valid, missing, and Q-flagged.
        row = "USC00000001" + "2000" + "01" + "PRCP"
        row += "00012   " + "-9999   " + "00025 X "
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "USC00000001.dly"
            path.write_text(row + "\n", encoding="ascii")
            got = parse_dly(path, "USC00000001")
        self.assertEqual(got, {"2000-01-01": 1.2})


if __name__ == "__main__":
    unittest.main()
