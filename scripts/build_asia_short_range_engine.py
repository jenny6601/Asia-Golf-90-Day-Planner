#!/usr/bin/env python3
"""Build a source-preserving short-range forecast model for 80 Asian subregions.

This is a normalized comparison layer, not a weighted forecast fusion. It keeps
provider values separate and emits agreement diagnostics only where at least
two providers share the same local hour.
"""
from __future__ import annotations
import json, math, sys
from datetime import date
from pathlib import Path
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

SOURCE_FILES = {
    "VISUAL_CROSSING": "visual-crossing-80-regions.json",
    "FORECA": "foreca-80-regions-private.json",
    "OPEN_METEO": "open-meteo-80-regions.json",
    "WEATHERAPI": "weatherapi-80-regions-private.json",
    "OPENWEATHER": "openweather-80-regions-private.json",
    "XWEATHER": "xweather-80-regions-private.json",
    "WORLD_WEATHER_ONLINE": "world-weather-online-80-regions-private.json",
}
SOURCE_ORDER = tuple(SOURCE_FILES)
FIELDS = {
    "temperature_c": ("temperature_c", "temperature", "temperature_c", "temperature_c", "temperature_c", "temperature_c", "temperature_c"),
    "precipitation_mm": ("precipitation_mm", "precipAccum", "precipitation_mm", "precipitation_mm", "precipitation_mm", "precipitation_mm", "precipitation_mm"),
    "feels_like_c": ("feels_like_c", "feelsLikeTemp", "feels_like_c", "feels_like_c", "feels_like_c", "feels_like_c", "feels_like_c"),
    "precipitation_probability_pct": ("precipitation_probability_pct", "precipProb", "precipitation_probability_pct", "precipitation_probability_pct", "precipitation_probability_pct", "precipitation_probability_pct", "precipitation_probability_pct"),
    "humidity_pct": ("humidity_pct", "relHumidity", "humidity_pct", "humidity_pct", "humidity_pct", "humidity_pct", "humidity_pct"),
    "wind_speed_kmh": ("wind_speed_kmh", "windSpeed", "wind_speed_kmh", "wind_speed_kmh", "wind_speed_kmh", "wind_speed_kmh", "wind_speed_kmh"),
    "wind_gust_kmh": ("wind_gust_kmh", "windGust", "wind_gust_kmh", "wind_gust_kmh", "wind_gust_kmh", "wind_gust_kmh", "wind_gust_kmh"),
    "cloud_cover_pct": ("cloud_cover_pct", "cloudiness", "cloud_cover_pct", "cloud_cover_pct", "cloud_cover_pct", "cloud_cover_pct", "cloud_cover_pct"),
}
INDEX = {source: index for index, source in enumerate(SOURCE_ORDER)}
# Gap-fill only: preserve every raw provider value and use the existing app
# baseline first; another provider is selected only when that field is absent.
# This is not a weighted average or a forecast-skill claim.
COMPLEMENT_PRIORITY = ("OPEN_METEO", "VISUAL_CROSSING", "FORECA", "WEATHERAPI", "OPENWEATHER", "XWEATHER", "WORLD_WEATHER_ONLINE")
COMPLEMENT_FIELDS = (
    "temperature_c", "feels_like_c", "precipitation_probability_pct",
    "humidity_pct", "cloud_cover_pct",
)
EXPECTED = {"JP","KR","CN","VN","TH","MY","SG","ID"}

def finite(x):
    return isinstance(x, (int,float)) and math.isfinite(x)

def load_doc(root, source, filename):
    doc=json.loads((root/filename).read_text(encoding="utf-8"))
    regions=doc.get("regions") or {}
    expected_ids=doc.get("expected_region_ids") or []
    if doc.get("expected_regions") != 80:
        raise ValueError(f"{filename}: expected 80-region registry")
    if doc.get("successful_regions") != len(regions) or doc.get("failed_regions") != 80-len(regions):
        raise ValueError(f"{filename}: regional counts do not match returned records")
    if expected_ids and (len(expected_ids)!=80 or len(set(expected_ids))!=80 or not set(regions).issubset(set(expected_ids))):
        raise ValueError(f"{filename}: invalid regional registry")
    return doc

def stamp(value):
    s=str(value or "").strip().replace(" ","T",1)
    return s[:16] if len(s)>=16 else None

def rows_for(region, source):
    if source=="VISUAL_CROSSING":
        return [r for day in region.get("days",[]) for r in day.get("hours",[])]
    return region.get("hourly",[])

def local_hour_map(region, source):
    out={}
    for row in rows_for(region,source):
        t=stamp(row.get("time_local") or row.get("time"))
        if t: out[t]=row
    return out

def field_value(row, source, metric):
    key=FIELDS[metric][INDEX[source]]
    value=row.get(key)
    return value if finite(value) else None

def build(root):
    root=Path(root)
    docs={s:load_doc(root,s,f) for s,f in SOURCE_FILES.items()}
    registries=[set(d.get("expected_region_ids") or d["regions"].keys()) for d in docs.values()]
    region_ids=set.union(*registries) if registries else set()
    if len(region_ids)!=80:
        raise ValueError(f"Expected 80 regional IDs across provider registries, found {len(region_ids)}")
    output_regions=[]
    for region_id in sorted(region_ids):
        source_docs={s:d["regions"].get(region_id) for s,d in docs.items()}
        timezones={x.get("timezone") for x in source_docs.values() if x and x.get("timezone")}
        if len(timezones)>1:
            output_regions.append({"subregion_id":region_id,"status":"timezone-mismatch","timezones":sorted(timezones),"hours":[]})
            continue
        tz=next(iter(timezones)) if timezones else None
        maps={s:local_hour_map(source_docs[s],s) if source_docs[s] else {} for s in SOURCE_FILES}
        if not tz:
            output_regions.append({"subregion_id":region_id,"status":"no-source-data","provider_coverage":{s:{"hour_count":0,"usable":False} for s in SOURCE_FILES},"hours":[]})
            continue
        all_times=sorted(set().union(*(set(m) for m in maps.values())))
        hours=[]
        for t in all_times:
            local_today=datetime.now(ZoneInfo(tz)).date()
            lead=(date.fromisoformat(t[:10])-local_today).days+1
            if lead<1 or lead>16: continue
            sources={}
            for s,m in maps.items():
                row=m.get(t)
                if row is None: continue
                sources[s]={metric:field_value(row,s,metric) for metric in FIELDS}
            metric_spread={}
            complemented={}
            for metric in FIELDS:
                available=[(source,sources[source][metric]) for source in COMPLEMENT_PRIORITY
                           if source in sources and finite(sources[source].get(metric))]
                values=[value for _,value in available]
                if metric=="precipitation_mm":
                    metric_spread[metric]={"source_count":len(values),"available_sources":[source for source,_ in available],
                        "min":None,"max":None,"spread":None,
                        "comparison_status":"excluded_pending_accumulation_window_semantics"}
                    continue
                metric_spread[metric]={"source_count":len(values),"available_sources":[source for source,_ in available],
                    "min":min(values) if values else None,"max":max(values) if values else None,
                    "spread":round(max(values)-min(values),3) if len(values)>=2 else None}
                if metric in COMPLEMENT_FIELDS:
                    chosen=available[0] if available else (None,None)
                    complemented[metric]={
                        "value":chosen[1],
                        "source_id":chosen[0],
                        "fallback_used":bool(chosen[0] and chosen[0]!="OPEN_METEO"),
                        "available_source_count":len(available),
                        "available_sources":[source for source,_ in available],
                        "status":"available" if chosen[0] else "missing"
                    }
            # Rainfall amounts remain source-specific until each provider's
            # accumulation interval is proven equivalent; do not silently fuse.
            precipitation_amount_candidates={
                source:sources[source].get("precipitation_mm")
                for source in sources if finite(sources[source].get("precipitation_mm"))
            }
            hours.append({"valid_time_local":t,"lead_day":lead,"sources":sources,
                "complemented":complemented,
                "precipitation_amount_candidates_mm":precipitation_amount_candidates,
                "agreement_diagnostics":metric_spread})
        provider_coverage={}
        for s,m in maps.items():
            source_doc=source_docs[s] or {}
            provider_coverage[s]={"hour_count":len(m),"first_hour":min(m) if m else None,"last_hour":max(m) if m else None,"timezone":source_doc.get("timezone"),"provider_timezone":source_doc.get("provider_timezone"),"timezone_alias_normalized":source_doc.get("timezone_alias_normalized",False),"usable":bool(m)}
        available_provider_count=sum(bool(m) for m in maps.values())
        status="ready" if hours and available_provider_count==len(SOURCE_FILES) else "partial" if hours else "no-common-horizon-data"
        output_regions.append({"subregion_id":region_id,"timezone":tz,"status":status,"available_provider_count":available_provider_count,"provider_coverage":provider_coverage,"hours":hours})
    return {
      "schema_version":1,
      "engine":"asia-short-range-source-preserving-v1",
      "generated_at_utc":datetime.now(timezone.utc).isoformat(),
      "scope":{"countries":sorted(EXPECTED),"subregions":len(output_regions),"lead_days":[1,16]},
      "policy":{"mode":"parallel-source-preservation","weighted_fusion":False,"missing_values":"null; never zero-filled","timezone":"exact local wall-clock alignment","agreement":"min/max/spread only; not forecast skill","gap_fill":"field-level Open-Meteo baseline with Visual Crossing then Foreca fallback only when missing; all raw values retained","precipitation_amount":"provider candidates preserved separately until accumulation windows are normalized"},
      "sources":{s:{"generated_at":d.get("generated_at"),"successful_regions":d.get("successful_regions")} for s,d in docs.items()},
      "regions":output_regions
    }

def main(path):
    root=Path(path)
    result=build(root)
    target=root/"asia-short-range-engine-v1.json"
    target.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding="utf-8")
    counts={k:sum(r["status"]==k for r in result["regions"]) for k in ("ready","partial","timezone-mismatch","no-common-horizon-data","no-source-data")}
    provider_totals={s:sum(bool(r.get("provider_coverage",{}).get(s,{}).get("usable")) for r in result["regions"]) for s in SOURCE_FILES}
    print(json.dumps({"output":str(target),"regions":len(result["regions"]),"statuses":counts,"provider_region_coverage":provider_totals,"weighted_fusion":False},ensure_ascii=False))
    # Partial coverage is an auditable result, not a build failure. Only a broken
    # registry or conflicting timezones blocks the engine output.

if __name__=="__main__":
    main(sys.argv[1] if len(sys.argv)>1 else "/tmp/asia-short-range-sources")
