import importlib.util, unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
SPEC=importlib.util.spec_from_file_location("aggregate_era5_hourly_jst",ROOT/"scripts/aggregate_era5_hourly_jst.py")
M=importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(M)
class Era5HourlyJstTests(unittest.TestCase):
 def setUp(self):
  self.mapping={"points":[{"subregionId":"JP-TEST","expectedEra5GridPoint":{"latitude":35.0,"longitude":139.0}}]}
  self.region={"subregionId":"JP-TEST","returnedGridPoint":{"latitude":35.0,"longitude":139.0},"hourlyRecords":[]}
  temps,rains=M.expected_times("2020-01-02")
  for ts in sorted(set(temps+rains)):
   self.region["hourlyRecords"].append({"validTimeUtc":ts.isoformat().replace("+00:00","Z"),
    **({"temperature2mK":283.15} if ts in temps else {}),**({"totalPrecipitationM":0.001} if ts in rains else {})})
  self.doc={"sourceId":M.SOURCE,"dataset":M.DATASET,"timezone":"Asia/Tokyo","dayBoundary":"00:00-24:00 Asia/Tokyo",
   "precipitationUnit":"m","temperatureUnit":"K","precipitationTemporalSemantics":M.PRECIP_SEMANTICS,
   "temperatureTemporalSemantics":M.TEMP_SEMANTICS,"regions":[self.region]}
 def test_jst_daily_values(self):
  r=M.build_daily(self.doc,self.mapping)["records"][0]
  self.assertEqual(r["validDate"],"2020-01-02"); self.assertEqual(r["precipitationMm"],24.0)
  self.assertEqual(r["temperatureMinC"],10.0); self.assertEqual(r["hourlyTemperatureSamples"],24)
  self.assertEqual(len(M.build_daily(self.doc,self.mapping)["records"]),1)
  self.assertEqual(M.build_daily(self.doc,self.mapping)["qualitySummary"]["rejectedDays"],0)
 def test_missing_hour_rejects_day(self):
  self.region["hourlyRecords"].pop()
  r=M.build_daily(self.doc,self.mapping)
  self.assertEqual(r["records"],[]); self.assertEqual(r["qualitySummary"]["rejectedDays"],1)
 def test_grid_mismatch_rejects_region(self):
  self.region["returnedGridPoint"]["latitude"]=35.25
  r=M.build_daily(self.doc,self.mapping)
  self.assertIn("returned_grid_point_does_not_match_planned_grid",r["rejectedDays"][0]["reason"])
 def test_rejects_wrong_accumulation_semantics(self):
  self.doc["precipitationTemporalSemantics"]="cumulative_since_00"
  with self.assertRaises(ValueError): M.build_daily(self.doc,self.mapping)
 def test_rejects_era5_land(self):
  self.doc["dataset"]="reanalysis-era5-land"
  with self.assertRaises(ValueError): M.build_daily(self.doc,self.mapping)
if __name__=="__main__": unittest.main()
