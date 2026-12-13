import importlib.util, json, tempfile, unittest
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from pathlib import Path
SCRIPT=Path(__file__).resolve().parents[1]/"scripts"/"build_asia_short_range_engine.py"
SPEC=importlib.util.spec_from_file_location("short_engine",SCRIPT)
M=importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(M)

def doc(source, key, offset=0, tz="Asia/Tokyo"):
    regions={}
    valid_date=(datetime.now(ZoneInfo(tz)).date()+timedelta(days=1)).isoformat()
    for i in range(80):
        row={"time_local":valid_date+"T10:00","temperature_c":20+offset,"feels_like_c":21+offset,"precipitation_probability_pct":30,"precipitation_mm":0.4,"humidity_pct":60,"wind_speed_kmh":8,"wind_gust_kmh":12,"cloud_cover_pct":40}
        if source=="FORECA":
            row={"time":valid_date+" 10:00","temperature":20+offset,"feelsLikeTemp":21+offset,"precipProb":30,"precipAccum":0.5,"relHumidity":60,"windSpeed":8,"windGust":12,"cloudCover":40}
        if source=="VISUAL_CROSSING":
            regions[f"R{i:02}"]={"timezone":tz,"days":[{"date_local":valid_date,"hours":[row]}]}
        else:
            regions[f"R{i:02}"]={"timezone":tz,"hourly":[row]}
    return {"expected_regions":80,"successful_regions":80,"failed_regions":0,"generated_at":"2026-11-29T00:00:00Z","regions":regions}

class EngineTests(unittest.TestCase):
    def test_build_preserves_sources_and_reports_spread_without_fusion(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)
            names={"VISUAL_CROSSING":"visual-crossing-80-regions.json","FORECA":"foreca-80-regions-private.json","OPEN_METEO":"open-meteo-80-regions.json","WEATHERAPI":"weatherapi-80-regions-private.json","OPENWEATHER":"openweather-80-regions-private.json","XWEATHER":"xweather-80-regions-private.json","WORLD_WEATHER_ONLINE":"world-weather-online-80-regions-private.json"}
            for s,n in names.items():
                (p/n).write_text(json.dumps(doc(s,"",{"VISUAL_CROSSING":0,"FORECA":1,"OPEN_METEO":2}.get(s,2))))
            result=M.build(p)
            self.assertEqual(result["scope"]["subregions"],80)
            self.assertFalse(result["policy"]["weighted_fusion"])
            hour=result["regions"][0]["hours"][0]
            self.assertEqual(set(hour["sources"]),set(names))
            self.assertEqual(hour["agreement_diagnostics"]["temperature_c"]["spread"],2)
            self.assertEqual(hour["sources"]["FORECA"]["temperature_c"],21)
            self.assertEqual(hour["complemented"]["temperature_c"]["source_id"],"OPEN_METEO")
            self.assertFalse(hour["complemented"]["temperature_c"]["fallback_used"])
            self.assertIn("OPEN_METEO",hour["precipitation_amount_candidates_mm"])
            self.assertEqual(hour["agreement_diagnostics"]["precipitation_mm"]["spread"],None)
            self.assertEqual(hour["agreement_diagnostics"]["precipitation_mm"]["comparison_status"],"excluded_pending_accumulation_window_semantics")
    def test_timezone_mismatch_is_not_merged(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)
            names={"VISUAL_CROSSING":"visual-crossing-80-regions.json","FORECA":"foreca-80-regions-private.json","OPEN_METEO":"open-meteo-80-regions.json","WEATHERAPI":"weatherapi-80-regions-private.json","OPENWEATHER":"openweather-80-regions-private.json","XWEATHER":"xweather-80-regions-private.json","WORLD_WEATHER_ONLINE":"world-weather-online-80-regions-private.json"}
            for s,n in names.items():
                (p/n).write_text(json.dumps(doc(s,"",tz="Asia/Seoul" if s=="FORECA" else "Asia/Tokyo")))
            result=M.build(p)
            self.assertEqual(result["regions"][0]["status"],"timezone-mismatch")
    def test_engine_uses_complementary_partial_provider_coverage(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)
            names={"VISUAL_CROSSING":"visual-crossing-80-regions.json","FORECA":"foreca-80-regions-private.json","OPEN_METEO":"open-meteo-80-regions.json","WEATHERAPI":"weatherapi-80-regions-private.json","OPENWEATHER":"openweather-80-regions-private.json","XWEATHER":"xweather-80-regions-private.json","WORLD_WEATHER_ONLINE":"world-weather-online-80-regions-private.json"}
            for s,n in names.items():
                data=doc(s,"",{"VISUAL_CROSSING":0,"FORECA":1,"OPEN_METEO":2}.get(s,2))
                data["expected_region_ids"]=[f"R{i:02}" for i in range(80)]
                if s=="VISUAL_CROSSING":
                    data["regions"].pop("R00")
                    data["successful_regions"]=79; data["failed_regions"]=1
                if s=="FORECA":
                    data["regions"].pop("R01")
                    data["successful_regions"]=79; data["failed_regions"]=1
                if s=="OPEN_METEO":
                    data["regions"]["R00"]["hourly"][0]["temperature_c"]=None
                (p/n).write_text(json.dumps(data))
            result=M.build(p)
            self.assertEqual(result["scope"]["subregions"],80)
            self.assertEqual(len(result["regions"]),80)
            r0=next(x for x in result["regions"] if x["subregion_id"]=="R00")
            r1=next(x for x in result["regions"] if x["subregion_id"]=="R01")
            self.assertEqual(r0["status"],"partial")
            self.assertEqual(r1["status"],"partial")
            self.assertNotIn("VISUAL_CROSSING",r0["hours"][0]["sources"])
            self.assertNotIn("FORECA",r1["hours"][0]["sources"])
            self.assertEqual(r0["hours"][0]["complemented"]["temperature_c"]["source_id"],"FORECA")
            self.assertTrue(r0["hours"][0]["complemented"]["temperature_c"]["fallback_used"])

    def test_all_provider_gaps_preserve_region_as_no_source_data(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)
            names={"VISUAL_CROSSING":"visual-crossing-80-regions.json","FORECA":"foreca-80-regions-private.json","OPEN_METEO":"open-meteo-80-regions.json","WEATHERAPI":"weatherapi-80-regions-private.json","OPENWEATHER":"openweather-80-regions-private.json","XWEATHER":"xweather-80-regions-private.json","WORLD_WEATHER_ONLINE":"world-weather-online-80-regions-private.json"}
            for s,n in names.items():
                data=doc(s,"")
                data["expected_region_ids"]=[f"R{i:02}" for i in range(80)]
                data["regions"].pop("R00")
                data["successful_regions"]=79; data["failed_regions"]=1
                (p/n).write_text(json.dumps(data))
            result=M.build(p)
            self.assertEqual(len(result["regions"]),80)
            r0=next(x for x in result["regions"] if x["subregion_id"]=="R00")
            self.assertEqual(r0["status"],"no-source-data")
            self.assertEqual(r0["hours"],[])
if __name__=="__main__": unittest.main()
