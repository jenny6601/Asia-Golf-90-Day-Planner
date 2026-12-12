import unittest
from datetime import date

from scripts.archive_ghcnd_observation_pilot import build_archive, parse_dly


def dly_line(station, year, month, element, values):
    cells = []
    for value, mflag, qflag, sflag in values:
        cells.append(f"{value:5d}{mflag}{qflag}{sflag}")
    return f"{station:<11}{year:04d}{month:02d}{element:<4}" + "".join(cells)


class GHCNObservationPilotTests(unittest.TestCase):
    def test_parser_converts_units_and_preserves_quality_flags(self):
        station = "USW00000001"
        text = "\n".join([
            dly_line(station, 2026, 12, "PRCP", [(12, " ", " ", "0"), (25, " ", "X", "0"), (-9999, " ", " ", "0")]),
            dly_line(station, 2026, 12, "TMAX", [(215, " ", " ", "0"), (220, " ", " ", "0"), (225, " ", " ", "0")]),
        ])
        result = parse_dly(text, station, date(2026, 12, 1), date(2026, 12, 3))
        self.assertEqual(result["2026-12-01"]["PRCP"]["value"], 1.2)
        self.assertIsNone(result["2026-12-02"]["PRCP"]["value"])
        self.assertEqual(result["2026-12-02"]["PRCP"]["qflag"], "X")
        self.assertIsNone(result["2026-12-03"]["PRCP"]["value"])
        self.assertEqual(result["2026-12-01"]["TMAX"]["value"], 21.5)

    def test_candidate_is_never_marked_approved(self):
        probe = {"results": [{
            "countryCode": "JP", "subregionId": "JP-TEST",
            "representativeCourseId": "test-course"
        }]}
        quality = {"regions": [{
            "subregionId": "JP-TEST",
            "bestCandidate": {
                "stationId": "USW00000001", "stationName": "TEST",
                "distanceKm": 12.5, "qualityTier": "limited",
                "elementCoveragePct": {"PRCP": 80}
            }
        }]}
        report = build_archive(
            probe, quality, date(2026, 12, 1), date(2026, 12, 3),
            downloader=lambda station_id: (dly_line(station_id, 2026, 12, "PRCP", [(10, " ", " ", "0")]), None)
        )
        row = report["results"][0]
        self.assertEqual(row["station"]["approvalStatus"], "not-approved-diagnostic-only")
        self.assertEqual(row["status"], "downloaded-with-recent-observations")
        self.assertEqual(row["validDayCounts"]["PRCP"], 1)

    def test_missing_candidate_is_explicit(self):
        report = build_archive(
            {"results": [{"countryCode": "SG", "subregionId": "SG-X"}]},
            {"regions": []}, date(2026, 12, 1), date(2026, 12, 3),
            downloader=lambda station_id: (None, "should not be called")
        )
        self.assertEqual(report["results"][0]["status"], "no-station-candidate")


if __name__ == "__main__":
    unittest.main()
