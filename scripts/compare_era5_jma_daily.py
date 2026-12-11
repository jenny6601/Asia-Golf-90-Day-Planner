#!/usr/bin/env python3
"""Compare validated daily ERA5 single-level reanalysis with JMA daily observations.

The input is a normalized daily ERA5 file produced from ERA5 hourly single-level
data. This script deliberately does not download data or infer daily boundaries.
"""
from __future__ import annotations
import argparse, json, math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MAPPING = ROOT / "config/global/era5-grid-points-japan.json"
ERA5_SOURCE = "ERA5_HOURLY_SINGLE_LEVELS"
JMA_SOURCE = "JMA_DAILY_OBSERVATION"
FIELDS = ("precipitationMm", "temperatureMinC", "temperatureMaxC")
BOUNDS = {"precipitationMm": (0, 1000), "temperatureMinC": (-60, 55), "temperatureMaxC": (-60, 55)}

def number(value):
    if isinstance(value, bool): return None
    try: x=float(value)
    except (TypeError, ValueError): return None
    return x if math.isfinite(x) else None

def distance_km(a,b):
    from math import asin,cos,radians,sin,sqrt
    p1,p2=radians(a["latitude"]),radians(b["latitude"])
    dl=radians(b["latitude"]-a["latitude"]); dn=radians(b["longitude"]-a["longitude"])
    h=sin(dl/2)**2+cos(p1)*cos(p2)*sin(dn/2)**2
    return 6371*2*asin(sqrt(h))

def in_bounds(field,value):
    x=number(value)
    return x is not None and BOUNDS[field][0] <= x <= BOUNDS[field][1]

def validate_era5_document(doc):
    issues=[]
    if doc.get("sourceId") != ERA5_SOURCE: issues.append("wrong_or_missing_era5_source_id")
    if doc.get("dataset") != "reanalysis-era5-single-levels": issues.append("not_era5_single_levels")
    if doc.get("timezone") != "Asia/Tokyo": issues.append("timezone_must_be_Asia/Tokyo")
    if doc.get("dayBoundary") != "00:00-24:00 Asia/Tokyo": issues.append("daily_boundary_not_jst_midnight_to_midnight")
    if doc.get("dailyAggregationValidated") is not True: issues.append("daily_aggregation_not_validated")
    if doc.get("precipitationUnit") != "mm": issues.append("precipitation_unit_must_be_mm")
    if doc.get("temperatureUnit") != "degC": issues.append("temperature_unit_must_be_degC")
    if not isinstance(doc.get("records"),list): issues.append("records_array_missing")
    return issues

def compare_region(region, era5_rows, station, max_distance_km=75.0, minimum_pairs=365):
    dist=distance_km(region["representativePoint"],station)
    er={r.get("validDate"):r for r in era5_rows if r.get("validDate")}
    jr={r.get("validDate"):r for r in station.get("records",[]) if r.get("validDate")}
    pairs=[]; rejected=0
    for day in sorted(set(er)&set(jr)):
        e,j=er[day],jr[day]
        if e.get("sourceId") != ERA5_SOURCE or e.get("dailyAggregationValidated") is not True: continue
        q=j.get("jmaQualityCodes") or {}
        if not all(number(q.get(f)) == 8 and in_bounds(f,j.get(f)) for f in FIELDS):
            rejected+=1; continue
        if not all(in_bounds(f,e.get(f)) for f in FIELDS): continue
        pairs.append((e,j))
    metrics={}
    for field in FIELDS:
        errors=[number(e[field])-number(j[field]) for e,j in pairs]
        metrics[field]={"pairedDays":len(errors),"mae":round(sum(abs(x) for x in errors)/len(errors),3) if errors else None,
                        "biasEra5MinusJma":round(sum(errors)/len(errors),3) if errors else None}
    wet={"hit":0,"miss":0,"falseAlarm":0,"correctNegative":0}
    for e,j in pairs:
        ew,jw=number(e["precipitationMm"])>=1,number(j["precipitationMm"])>=1
        if ew and jw: wet["hit"]+=1
        elif ew: wet["falseAlarm"]+=1
        elif jw: wet["miss"]+=1
        else: wet["correctNegative"]+=1
    issues=[]
    if dist>max_distance_km: issues.append("station_outside_maximum_distance")
    if len(pairs)<minimum_pairs: issues.append("insufficient_paired_days")
    if station.get("sourceId")!=JMA_SOURCE: issues.append("wrong_or_missing_jma_source_id")
    if station.get("qualityPolicyStatus")!="validated": issues.append("jma_quality_policy_not_validated")
    return {"regionId":region["subregionId"],"stationId":station.get("stationId"),"stationName":station.get("name"),
            "stationDistanceKm":round(dist,2),"pairedDays":len(pairs),"jmaRejectedDays":rejected,
            "metrics":metrics,"wetDayContingencyAt1mm":wet,
            "status":"comparison-available" if not issues else "comparison-limited","issues":issues}

def build_report(era5,jma,mapping,max_distance_km=75,minimum_pairs=365):
    input_issues=validate_era5_document(era5)
    if input_issues: raise ValueError("ERA5 input rejected: "+", ".join(input_issues))
    if jma.get("sourceId")!=JMA_SOURCE or jma.get("qualityPolicy",{}).get("status")!="validated":
        raise ValueError("JMA input must have validated source and quality policy")
    if not isinstance(jma.get("stations"),list): raise ValueError("JMA stations[] missing")
    by_region={}
    for st in jma["stations"]:
        by_region.setdefault(st.get("regionId"),[]).append(st)
    rows_by_region={}
    for row in era5["records"]:
        if row.get("timezone")!="Asia/Tokyo" or row.get("dayBoundary")!="00:00-24:00 Asia/Tokyo":
            raise ValueError("ERA5 record has non-JST daily boundary")
        rows_by_region.setdefault(row.get("subregionId"),[]).append(row)
    results={}
    for region in mapping["points"]:
        sid=region["subregionId"]
        candidates=by_region.get(sid,[])
        if not candidates:
            results[sid]={"status":"not-available","reason":"no JMA station assigned"}; continue
        station=min(candidates,key=lambda st:distance_km(region["representativePoint"],st))
        results[sid]=compare_region(region,rows_by_region.get(sid,[]),station,max_distance_km,minimum_pairs)
    return {"schemaVersion":1,"status":"japan-era5-jma-diagnostic-complete-not-activated",
            "era5SourceId":ERA5_SOURCE,"jmaSourceId":JMA_SOURCE,"period":era5.get("period"),
            "regions":results,"activationPolicy":{"climateBaselineEnabled":False,"forecastEnabled":False,"biasCorrectionEnabled":False}}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("era5_file",type=Path); p.add_argument("jma_file",type=Path)
    p.add_argument("--mapping",type=Path,default=MAPPING)
    p.add_argument("--max-distance-km",type=float,default=75)
    p.add_argument("--minimum-pairs",type=int,default=365)
    p.add_argument("--output",type=Path,default=Path("data/processed/japan-era5-jma-diagnostic.json"))
    a=p.parse_args()
    era5=json.loads(a.era5_file.read_text(encoding="utf-8")); jma=json.loads(a.jma_file.read_text(encoding="utf-8"))
    mapping=json.loads(a.mapping.read_text(encoding="utf-8"))
    report=build_report(era5,jma,mapping,a.max_distance_km,a.minimum_pairs)
    target=ROOT/a.output; target.parent.mkdir(parents=True,exist_ok=True)
    target.write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({"status":report["status"],"regions":len(report["regions"]),"available":sum(x.get("status")=="comparison-available" for x in report["regions"].values()),"output":str(target)},ensure_ascii=False))
if __name__=="__main__": raise SystemExit(main())
