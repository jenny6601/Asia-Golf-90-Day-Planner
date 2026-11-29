import json, unittest, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from validate_okinawa_jma_batch_manifest import validate

class OkinawaJmaBatchManifestTests(unittest.TestCase):
    def setUp(self):
        self.data=json.loads(Path("config/okinawa/jma-daily-acquisition-batch-1991-2020.json").read_text(encoding="utf-8"))

    def test_primary_batch_covers_five_regions(self):
        result=validate(self.data)
        self.assertEqual(result["primaryStations"],5)
        self.assertEqual(result["regions"],5)

    def test_each_primary_station_has_three_daily_elements(self):
        for station in self.data["stations"]:
            self.assertEqual(set(station["requiredElements"]),{"PRCP","TMAX","TMIN"})

    def test_rain_gauge_only_station_is_not_misclassified(self):
        self.assertEqual(self.data["supplementaryRainGauge"]["requiredElements"],["PRCP"])
        self.assertFalse(self.data["supplementaryRainGauge"]["includedInPrimaryBatch"])

    def test_no_activation_before_historical_quality_audit(self):
        gate=self.data["approvalGate"]
        self.assertFalse(gate["stationApproved"])
        self.assertFalse(gate["weatherIngestionEnabled"])

if __name__ == "__main__":
    unittest.main()
