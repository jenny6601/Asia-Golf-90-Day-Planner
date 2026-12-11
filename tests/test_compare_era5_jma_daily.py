import importlib.util, unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
SPEC=importlib.util.spec_from_file_location("compare_era5_jma_daily",ROOT/"scripts/compare_era5_jma_daily.py")
M=importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(M)

class Era5JmaDailyTests(unittest.TestCase):
 def setUp(self):
  self.region={"subregionId":"JP-TEST","representativePoint":{"latitude":35,"longitude":139}}
  self.era={"sourceId":M.ERA5_SOURCE,"dataset":"reanalysis-era5-single-levels","timezone":"Asia/Tokyo",
   "dayBoundary":"00:00-24:00 Asia/Tokyo","dailyAggregationValidated":True,"precipitationUnit":"mm","temperatureUnit":"degC",
   "period":{"start":"1991-01-01","end":"2020-12-31"},"records":[
    {"subregionId":"JP-TEST","validDate":f"1991-01-0{i}","sourceId":M.ERA5_SOURCE,"timezone":"Asia/Tokyo",
     "dayBoundary":"00:00-24:00 Asia/Tokyo","dailyAggregationValidated":True,"precipitationMm":v,
     "temperatureMinC":4,"temperatureMaxC":11} for i,v in enumerate([0,2,4],1)]}
  self.jma={"sourceId":M.JMA_SOURCE,"qualityPolicy":{"status":"validated"},"stations":[
   {"sourceId":M.JMA_SOURCE,"qualityPolicyStatus":"validated","stationId":"X","name":"Test","regionId":"JP-TEST",
    "latitude":35,"longitude":139,"records":[{"validDate":f"1991-01-0{i}","precipitationMm":v,"temperatureMinC":3,
    "temperatureMaxC":10,"jmaQualityCodes":{"precipitationMm":8,"temperatureMinC":8,"temperatureMaxC":8}}
    for i,v in enumerate([0,1,5],1)]}]}
  self.mapping={"points":[self.region]}
 def test_comparison_metrics_and_wet_day_counts(self):
  result=M.build_report(self.era,self.jma,self.mapping,minimum_pairs=3)["regions"]["JP-TEST"]
  self.assertEqual(result["status"],"comparison-available")
  self.assertEqual(result["metrics"]["precipitationMm"]["biasEra5MinusJma"],0)
  self.assertEqual(result["wetDayContingencyAt1mm"],{"hit":2,"miss":0,"falseAlarm":0,"correctNegative":1})
 def test_rejects_era5_land_or_unverified_daily_aggregation(self):
  bad=dict(self.era); bad["sourceId"]="ERA5_LAND_HOURLY_TIMESERIES"
  with self.assertRaises(ValueError): M.build_report(bad,self.jma,self.mapping)
  bad=dict(self.era); bad["dailyAggregationValidated"]=False
  with self.assertRaises(ValueError): M.build_report(bad,self.jma,self.mapping)
 def test_requires_exact_jst_day_boundary(self):
  bad=dict(self.era); bad["dayBoundary"]="UTC calendar day"
  with self.assertRaises(ValueError): M.build_report(bad,self.jma,self.mapping)
 def test_quality_code_8_with_missing_value_is_not_paired(self):
  self.jma["stations"][0]["records"][0]["precipitationMm"]=None
  result=M.build_report(self.era,self.jma,self.mapping,minimum_pairs=1)["regions"]["JP-TEST"]
  self.assertEqual(result["pairedDays"],2)
  self.assertEqual(result["jmaRejectedDays"],1)
 def test_missing_station_remains_unavailable(self):
  self.jma["stations"]=[]
  result=M.build_report(self.era,self.jma,self.mapping)["regions"]["JP-TEST"]
  self.assertEqual(result["status"],"not-available")

if __name__=="__main__": unittest.main()
