import unittest
from scripts.audit_mss_changi_daily import month_sequence, parse_rain, parse_table_rows, parse_ghcn_dly, scores

class Stage4GTests(unittest.TestCase):
    def test_month_sequence_30_years(self):
        months=month_sequence(1991,2020)
        self.assertEqual(len(months),360)
        self.assertEqual(months[0],(1991,1))
        self.assertEqual(months[-1],(2020,12))

    def test_missing_is_not_zero(self):
        self.assertIsNone(parse_rain("_"))
        self.assertIsNone(parse_rain("—"))
        self.assertEqual(parse_rain("0"),0.0)

    def test_parse_daily_rows(self):
        rows=[["Day","Daily Rainfall Total"],["1","0"],["2","13.8"],["3","_"],["31","2.4"]]
        self.assertEqual(parse_table_rows(rows,2024,1),{"2024-01-01":0.0,"2024-01-02":13.8})
        self.assertNotIn("2024-01-31",parse_table_rows(rows,2024,1))

    def test_duplicate_day_rejected(self):
        with self.assertRaises(ValueError):
            parse_table_rows([["1","0"],["1","2"]],2024,1)

    def test_scores(self):
        obs={"2024-01-01":0.0,"2024-01-02":5.0,"2024-01-03":0.0}
        model={"2024-01-01":0.0,"2024-01-02":2.0,"2024-01-03":3.0}
        s=scores(obs,model,sorted(obs))
        self.assertEqual(s["hits"],1)
        self.assertEqual(s["falseAlarms"],1)
        self.assertEqual(s["POD"],1.0)
        self.assertEqual(s["FAR"],0.5)

    def test_ghcn_same_station_parser(self):
        # One PRCP day: 12.3 mm, unflagged.
        line="SNM00048698"+"199101"+"PRCP"+"01230"+ "  "+"   "
        values=parse_ghcn_dly(line)
        self.assertEqual(values["1991-01-01"],123.0) # GHCN units: tenths of mm

if __name__=="__main__":
    unittest.main()
