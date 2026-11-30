import json
import sys
import tempfile
import unittest
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.build_public_short_range_forecast import build

class PublicForecastPublisherTests(unittest.TestCase):
    def write_doc(self, root, filename, provider):
        regions = {}
        for i in range(80):
            rid = f"R{i:02d}"
            if provider == "visual_crossing":
                regions[rid] = {"timezone":"Asia/Tokyo","provider_timezone":"Asia/Tokyo","days":[{"hours":[
                    {"time_local":"2026-12-01T08:00","temperature_c":8},
                    {"time_local":"2026-12-01T09:00","temperature_c":9,"precipitation_mm":None},
                    {"time_local":"2026-12-01T14:00","temperature_c":14},
                    {"time_local":"2026-12-01T15:00","temperature_c":15}
                ]}]}
            elif provider == "open_meteo":
                regions[rid] = {"timezone":"Asia/Tokyo","hourly":[
                    {"time_local":"2026-12-01T09:00","temperature_c":10},
                    {"time_local":"2026-12-01T14:00","temperature_c":15}
                ]}
            else:
                regions[rid] = {"timezone":"Asia/Tokyo","three_hourly":[
                    {"time":"2026-12-01T12:00+09:00","temperature":11,"precipAccum":0.2,"precipProb":30},
                    {"time":"2026-12-01T15:00+09:00","temperature":14,"precipAccum":0.3,"precipProb":40}
                ],"daily":[{"time":"2026-12-01","minTemp":8,"maxTemp":16,"precipProb":50}]}
        doc = {"expected_regions":80,"successful_regions":80,"failed_regions":0,
               "generated_at":"2026-12-01T00:00:00Z","regions":regions}
        (root / filename).write_text(json.dumps(doc),encoding="utf-8")

    def test_builds_three_provider_document_without_hourly_fabrication(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            self.write_doc(root,"visual-crossing-80-regions.json","visual_crossing")
            self.write_doc(root,"open-meteo-80-regions.json","open_meteo")
            self.write_doc(root,"foreca-80-regions-private.json","foreca")
            result=build(root)
            self.assertEqual(result["region_count"],80)
            vc=result["regions"]["R00"]["providers"]["visual_crossing"]["hourly"]
            self.assertEqual([x["time_local"][11:16] for x in vc],["09:00","14:00"])
            self.assertIsNone(vc[0]["precipitation_mm"])
            foreca=result["regions"]["R00"]["providers"]["foreca"]
            self.assertEqual(foreca["temporal_resolution"],"3-hourly")
            self.assertEqual([x["interval_hours"] for x in foreca["three_hourly"]],[3,3])
            self.assertEqual(foreca["three_hourly"][0]["precipitation_mm"],0.2)
            self.assertNotIn("api_key",json.dumps(result).lower())
            self.assertNotIn("resolved_address",json.dumps(result))

    def test_incomplete_provider_blocks_publish(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            for filename,provider in [
                ("visual-crossing-80-regions.json","visual_crossing"),
                ("open-meteo-80-regions.json","open_meteo"),
                ("foreca-80-regions-private.json","foreca")]:
                self.write_doc(root,filename,provider)
            path=root/"foreca-80-regions-private.json"
            doc=json.loads(path.read_text()); doc["successful_regions"]=79
            path.write_text(json.dumps(doc))
            with self.assertRaisesRegex(ValueError,"cover all 80"):
                build(root)

if __name__ == "__main__":
    unittest.main()
