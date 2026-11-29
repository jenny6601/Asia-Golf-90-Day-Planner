#!/usr/bin/env python3
"""Create a private, same-local-hour comparison for Open-Meteo, VC and Foreca.

This measures inter-provider agreement, not forecast accuracy. Precipitation
amounts are intentionally excluded until each provider's accumulation window
semantics are verified. All timestamps are aligned as local wall-clock hours.
"""
from __future__ import annotations
import json, math, sys
from pathlib import Path
from collections import defaultdict

FIELDS = {
    "temperature_c": ("temperature_c", "temperature", "temperature_c"),
    "feels_like_c": ("feels_like_c", "feelsLikeTemp", "feels_like_c"),
    "humidity_pct": ("humidity_pct", "relHumidity", "humidity_pct"),
    "wind_speed_kmh": ("wind_speed_kmh", "windSpeed", "wind_speed_kmh"),
    "wind_gust_kmh": ("wind_gust_kmh", "windGust", "wind_gust_kmh"),
    "precipitation_probability_pct": ("precipitation_probability_pct", "precipProb", "precipitation_probability_pct"),
}
PAIRS = [("VISUAL_CROSSING","FORECA"),("VISUAL_CROSSING","OPEN_METEO"),("FORECA","OPEN_METEO")]

def numeric(x):
    return isinstance(x,(int,float)) and math.isfinite(x)

def load(path):
    doc=json.loads(Path(path).read_text(encoding="utf-8"))
    if doc.get("expected_regions") != 80 or doc.get("successful_regions") != 80 or doc.get("failed_regions") != 0:
        raise ValueError(f"{path}: expected complete 80-region source artifact")
    return doc["regions"]

def hourly_map(region, source):
    rows=[]
    if source=="VISUAL_CROSSING":
        rows=[h for d in region.get("days",[]) for h in d.get("hours",[])]
    else:
        rows=region.get("hourly",[])
    out={}
    for row in rows:
        stamp=row.get("time_local") or row.get("time")
        if stamp:
            out[str(stamp)[:16]]=row
    return out

def main(root):
    root=Path(root)
    docs={
        "VISUAL_CROSSING":load(root/"visual-crossing-80-regions.json"),
        "FORECA":load(root/"foreca-80-regions-private.json"),
        "OPEN_METEO":load(root/"open-meteo-80-regions.json"),
    }
    report={"schema_version":1,"scope":"80 regions; same local-hour inter-provider agreement",
            "interpretation":"Agreement only; not verification against observations or forecast skill.",
            "precipitation_amount_comparison":"excluded_pending_accumulation_window_semantics",
            "pairs":{},"region_count":80}
    for left,right in PAIRS:
        metric_rows=defaultdict(list); region_overlap=[]
        for rid in sorted(docs[left]):
            if rid not in docs[right]:
                continue
            lm=hourly_map(docs[left][rid],left); rm=hourly_map(docs[right][rid],right)
            common=sorted(set(lm)&set(rm))
            region_overlap.append(len(common))
            for metric, keys in FIELDS.items():
                akey=keys[["VISUAL_CROSSING","FORECA","OPEN_METEO"].index(left)]
                bkey=keys[["VISUAL_CROSSING","FORECA","OPEN_METEO"].index(right)]
                for stamp in common:
                    a,b=lm[stamp].get(akey),rm[stamp].get(bkey)
                    if numeric(a) and numeric(b):
                        metric_rows[metric].append((float(a),float(b)))
        metrics={}
        for metric, pairs in metric_rows.items():
            diffs=[a-b for a,b in pairs]
            metrics[metric]={"matched_hour_count":len(pairs),
                "mae":round(sum(abs(x) for x in diffs)/len(diffs),3) if diffs else None,
                "bias_left_minus_right":round(sum(diffs)/len(diffs),3) if diffs else None}
        report["pairs"][left+"_vs_"+right]={
            "regions_matched":len(region_overlap),
            "regions_with_overlap":sum(n>0 for n in region_overlap),
            "matched_hour_min":min(region_overlap) if region_overlap else 0,
            "matched_hour_median":sorted(region_overlap)[len(region_overlap)//2] if region_overlap else 0,
            "metrics":metrics}
    (root/"three-source-agreement-report.json").write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding="utf-8")
    print(json.dumps({k:{"regions":v["regions_matched"],"metrics":v["metrics"]} for k,v in report["pairs"].items()},ensure_ascii=False))

if __name__=="__main__":
    main(sys.argv[1] if len(sys.argv)>1 else "/tmp/asia-short-range-sources")
