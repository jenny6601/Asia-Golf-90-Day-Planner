import importlib.util, json, tempfile, unittest
from pathlib import Path
SCRIPT=Path(__file__).resolve().parents[1]/"scripts"/"build_asia_short_range_engine.py"
SPEC=importlib.util.spec_from_file_location("short_engine",SCRIPT)
M=importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(M)

def doc(source, key, offset=0, tz="Asia/Tokyo"):
    regions={}
    for i in range(80):
        row={"time_local":"2026-12-01T10:00","temperature_c":20+offset,"feels_like_c":21+offset,"precipitation_probability_pct":30,"humidity_pct":60,"wind_speed_kmh":8,"wind_gust_kmh":12,"cloud_cover_pct":40}
        if source=="FORECA":
            row={"time":"2026-12-01 10:00","temperature":20+offset,"feelsLikeTemp":21+offset,"precipProb":30,"relHumidity":60,"windSpeed":8,"windGust":12,"cloudCover":40}
        if source=="VISUAL_CROSSING":
            regions[f"R{i:02}"]={"timezone":tz,"days":[{"date_local":"2026-12-01","hours":[row]}]}
        else:
            regions[f"R{i:02}"]={"timezone":tz,"hourly":[row]}
    return {"expected_regions":80,"successful_regions":80,"failed_regions":0,"generated_at":"2026-11-29T00:00:00Z","regions":regions}

class EngineTests(unittest.TestCase):
    def test_build_preserves_sources_and_reports_spread_without_fusion(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)
            names={"VISUAL_CROSSING":"visual-crossing-80-regions.json","FORECA":"foreca-80-regions-private.json","OPEN_METEO":"open-meteo-80-regions.json"}
            for s,n in names.items():
                (p/n).write_text(json.dumps(doc(s,"",{"VISUAL_CROSSING":0,"FORECA":1,"OPEN_METEO":2}[s])))
            result=M.build(p)
            self.assertEqual(result["scope"]["subregions"],80)
            self.assertFalse(result["policy"]["weighted_fusion"])
            hour=result["regions"][0]["hours"][0]
            self.assertEqual(set(hour["sources"]),set(names))
            self.assertEqual(hour["agreement_diagnostics"]["temperature_c"]["spread"],2)
            self.assertEqual(hour["sources"]["FORECA"]["temperature_c"],21)
    def test_timezone_mismatch_is_not_merged(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)
            names={"VISUAL_CROSSING":"visual-crossing-80-regions.json","FORECA":"foreca-80-regions-private.json","OPEN_METEO":"open-meteo-80-regions.json"}
            for s,n in names.items():
                (p/n).write_text(json.dumps(doc(s,"",tz="Asia/Seoul" if s=="FORECA" else "Asia/Tokyo")))
            result=M.build(p)
            self.assertEqual(result["regions"][0]["status"],"timezone-mismatch")
    def test_incomplete_provider_is_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d); f=p/"visual-crossing-80-regions.json"
            f.write_text(json.dumps({"expected_regions":80,"successful_regions":79,"failed_regions":1,"regions":{}}))
            with self.assertRaisesRegex(ValueError,"incomplete 80-region"):
                M.load_doc(p,"VISUAL_CROSSING",f.name)
if __name__=="__main__": unittest.main()
