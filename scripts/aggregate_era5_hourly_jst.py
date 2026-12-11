#!/usr/bin/env python3
"""Aggregate ERA5 hourly single-level fields into strict JST daily records."""
from __future__ import annotations
import argparse, json, math
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo
SOURCE="ERA5_HOURLY_SINGLE_LEVELS"; DATASET="reanalysis-era5-single-levels"
TZ=ZoneInfo("Asia/Tokyo"); UTC=timezone.utc
PRECIP_SEMANTICS="ERA5_FORECAST_HOURLY_PREVIOUS_POSTPROCESSING"
TEMP_SEMANTICS="INSTANTANEOUS_AT_VALID_TIME"
def finite(v):
    if isinstance(v,bool): return None
    try: x=float(v)
    except (TypeError,ValueError): return None
    return x if math.isfinite(x) else None
def parse_utc(v):
    if not isinstance(v,str): raise ValueError("validTimeUtc must be ISO-8601")
    try: d=datetime.fromisoformat(v.replace("Z","+00:00"))
    except ValueError as e: raise ValueError("invalid validTimeUtc") from e
    if d.tzinfo is None or d.utcoffset()!=timedelta(0): raise ValueError("validTimeUtc must be explicit UTC")
    if d.minute or d.second or d.microsecond: raise ValueError("validTimeUtc must be on an exact hour")
    return d.astimezone(UTC)
def expected_times(day):
    d=date.fromisoformat(day); start=datetime.combine(d,time.min,TZ)
    temps=[(start+timedelta(hours=h)).astimezone(UTC) for h in range(24)]
    rains=[(start+timedelta(hours=h+1)).astimezone(UTC) for h in range(24)]
    return temps,rains
def validate_document(doc):
    e=[]
    checks={"sourceId":SOURCE,"dataset":DATASET,"timezone":"Asia/Tokyo","dayBoundary":"00:00-24:00 Asia/Tokyo",
            "precipitationUnit":"m","temperatureUnit":"K",
            "precipitationTemporalSemantics":PRECIP_SEMANTICS,"temperatureTemporalSemantics":TEMP_SEMANTICS}
    for k,v in checks.items():
        if doc.get(k)!=v: e.append(k+"_invalid")
    if not isinstance(doc.get("regions"),list): e.append("regions_array_missing")
    return e
def validate_grid(region,expected):
    a=region.get("returnedGridPoint") or {}; w=expected.get("expectedEra5GridPoint") or {}
    if not all(isinstance(a.get(k),(int,float)) for k in ("latitude","longitude")): return ["returned_grid_coordinates_missing"]
    if abs(a["latitude"]-w.get("latitude",999))>1e-6 or abs(a["longitude"]-w.get("longitude",999))>1e-6:
        return ["returned_grid_point_does_not_match_planned_grid"]
    return []
def aggregate_region_day(region,day):
    rows=region.get("hourlyRecords")
    if not isinstance(rows,list): return None,["hourly_records_missing"]
    parsed={}; issues=[]
    for r in rows:
        try: ts=parse_utc(r.get("validTimeUtc"))
        except (ValueError,AttributeError): issues.append("invalid_hourly_timestamp"); continue
        key=ts.isoformat()
        if key in parsed: issues.append("duplicate_hourly_timestamp")
        parsed[key]=r
    tt,rt=expected_times(day); temps=[]; rain=[]
    for ts in tt:
        r=parsed.get(ts.isoformat()); v=finite(r.get("temperature2mK")) if r else None
        if v is None: issues.append("missing_temperature_hour")
        elif not 180<=v<=330: issues.append("temperature_out_of_physical_range")
        else: temps.append(v-273.15)
    for ts in rt:
        r=parsed.get(ts.isoformat()); v=finite(r.get("totalPrecipitationM")) if r else None
        if v is None: issues.append("missing_precipitation_hour")
        elif not 0<=v<=0.5: issues.append("precipitation_out_of_physical_range")
        else: rain.append(v*1000)
    if issues: return None,sorted(set(issues))
    return {"subregionId":region["subregionId"],"validDate":day,"sourceId":SOURCE,"timezone":"Asia/Tokyo",
            "dayBoundary":"00:00-24:00 Asia/Tokyo","dailyAggregationValidated":True,
            "precipitationMm":round(sum(rain),3),"temperatureMinC":round(min(temps),3),
            "temperatureMaxC":round(max(temps),3),"hourlyTemperatureSamples":24,"hourlyPrecipitationIntervals":24},[]
def build_daily(doc,mapping):
    errors=validate_document(doc)
    if errors: raise ValueError("Hourly ERA5 input rejected: "+", ".join(errors))
    m={x["subregionId"]:x for x in mapping.get("points",[])}; out=[]; rejected=[]
    for region in doc["regions"]:
        sid=region.get("subregionId"); expected=m.get(sid)
        if expected is None: rejected.append({"subregionId":sid,"reason":["subregion_not_in_japan_grid_mapping"]}); continue
        ge=validate_grid(region,expected)
        if ge: rejected.append({"subregionId":sid,"reason":ge}); continue
        days=set()
        for r in region.get("hourlyRecords",[]):
            if "temperature2mK" not in r: continue
            try: days.add(parse_utc(r["validTimeUtc"]).astimezone(TZ).date().isoformat())
            except (ValueError,KeyError,TypeError): pass
        for day in sorted(days):
            record,issues=aggregate_region_day(region,day)
            if record: out.append(record)
            else: rejected.append({"subregionId":sid,"validDate":day,"reason":issues})
    return {"schemaVersion":1,"sourceId":SOURCE,"dataset":DATASET,"timezone":"Asia/Tokyo",
            "dayBoundary":"00:00-24:00 Asia/Tokyo","precipitationUnit":"mm","temperatureUnit":"degC",
            "dailyAggregationValidated":True,"period":{"start":min((r["validDate"] for r in out),default=None),
            "end":max((r["validDate"] for r in out),default=None)},"records":out,"rejectedDays":rejected,
            "qualitySummary":{"acceptedDays":len(out),"rejectedDays":len(rejected)},
            "activationPolicy":{"climateBaselineEnabled":False,"forecastEnabled":False,"biasCorrectionEnabled":False}}
def main():
    p=argparse.ArgumentParser(description=__doc__); p.add_argument("hourly_file",type=Path)
    p.add_argument("--mapping",type=Path,default=Path("config/global/era5-grid-points-japan.json"))
    p.add_argument("--output",type=Path,default=Path("data/processed/japan-era5-daily-jst.json")); a=p.parse_args()
    d=json.loads(a.hourly_file.read_text(encoding="utf-8")); m=json.loads(a.mapping.read_text(encoding="utf-8"))
    result=build_daily(d,m); a.output.parent.mkdir(parents=True,exist_ok=True)
    a.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps(result["qualitySummary"],ensure_ascii=False))
if __name__=="__main__": raise SystemExit(main())
