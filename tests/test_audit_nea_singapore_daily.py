import unittest
from scripts.audit_nea_singapore_daily import normalize_records, contingency, build_report

class Stage4FTests(unittest.TestCase):
    def test_missing_is_not_zero_and_station_filter(self):
        rows=[
            {"station":"Changi","date":"2010-01-01","daily_rainfall_total":"0"},
            {"station":"Changi","date":"2010-01-02","daily_rainfall_total":"na"},
            {"station":"Unknown","date":"2010-01-01","daily_rainfall_total":"2"},
        ]
        grouped,rejected=normalize_records(rows)
        self.assertEqual(grouped["Changi"],[{"validDate":"2010-01-01","precipitationMm":0.0}])
        self.assertEqual(rejected,{"missingRainfall":1,"invalidDate":0,"unknownStation":1})

    def test_duplicate_station_day_fails(self):
        rows=[
            {"station":"Changi","date":"2010-01-01","daily_rainfall_total":"0"},
            {"station":"Changi","date":"2010-01-01","daily_rainfall_total":"1"},
        ]
        with self.assertRaises(ValueError):
            normalize_records(rows)

    def test_contingency_metrics(self):
        result=contingency([(0,0),(2,2),(0,3),(4,0)])
        self.assertEqual(result["pairedDays"],4)
        self.assertEqual(result["POD"],0.5)
        self.assertEqual(result["FAR"],0.5)
        self.assertAlmostEqual(result["CSI"],1/3)

    def test_report_marks_daily_boundary_unharmonized(self):
        report=build_report([{"station":"Changi","date":"2010-01-01","daily_rainfall_total":"0"}])
        self.assertEqual(report["status"],"official-open-data-pilot-not-approved")
        self.assertEqual(report["stations"][0]["dailyBoundaryStatus"],"not-harmonized")
        self.assertIn("2009-01-01 through 2017-11-30",report["stations"][0]["coverageWindow"])

if __name__=="__main__": unittest.main()
