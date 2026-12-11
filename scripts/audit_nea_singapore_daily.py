#!/usr/bin/env python3
"""Fetch and audit Singapore NEA's openly licensed 2009-2017 daily dataset.

Stage 4F revision: strict public API pagination and station-day audit.

This is a bounded official-source pilot. It never scrapes the MSS portal,
does not infer missing rainfall as zero, and does not enable forecast ingestion.
"""
from __future__ import annotations
import argparse, json, math, time
from datetime import date
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

DATASET_ID = "d_03bb2eb67ad645d0188342fa74ad7066"
API = "https://data.gov.sg/api/action/datastore_search"
# Coordinates transcribed from MSS/NEA Station Records (2021-11).
STATIONS = {
    "Changi": (1.3678, 103.9826, "Jan 1981-current"),
    "Seletar": (1.4166, 103.8654, "Jan 1980-current"),
    "Tai Seng": (1.3399, 103.8878, "Jan 1980-current"),
    "Jurong Pier": (1.3081, 103.7100, "Jan 1980-current"),
    "Paya Lebar": (1.3524, 103.9007, "Jan 1980-current"),
    "Tengah": (1.3858, 103.7114, "Jan 1980-current"),
    "Clementi": (1.3337, 103.7768, "Jan 1980-current"),
    "Sembawang": (1.4252, 103.8202, "Jan 1991-current"),
    "Sentosa Island": (1.2500, 103.8279, "Jan 1980-current"),
    "Macritchie Reservoir": (1.3417, 103.8338, "Jan 1980-current"),
    "Pasir Ris (West)": (1.3863, 103.9412, "Jan 1980-current"),
    "Jurong (West)": (1.3455, 103.6806, "Jan 1980-current"),
    "Admiralty": (1.4439, 103.7854, "Jan 2009-current"),
    "Semakau Island": (1.1890, 103.7680, "Jan 2009-current"),
    "Pulau Ubin": (1.4168, 103.9673, "Jan 2009-current"),
    "Newton": (1.3106, 103.8365, "Oct 2009-current"),
    "Marina Barrage": (1.2799, 103.8703, "Jul 2010-current"),
}

def number(value):
    if value is None or str(value).strip().lower() in {"", "na", "n/a", "null", "-", "///"}:
        return None
    try:
        x = float(value)
        return x if math.isfinite(x) and x >= 0 else None
    except (TypeError, ValueError):
        return None

def fetch_records(opener=urlopen, page_size=1000, pause=0.15):
    records, offset, total = [], 0, None
    while total is None or offset < total:
        query = urlencode({"resource_id": DATASET_ID, "limit": page_size, "offset": offset})
        req = Request(f"{API}?{query}", headers={"User-Agent": "AsiaGolfClimate-Research/1.0"})
        with opener(req, timeout=45) as response:
            payload = json.loads(response.read().decode("utf-8"))
        if not payload.get("success"):
            raise RuntimeError(f"data.gov.sg datastore API returned success=false at offset {offset}")
        result = payload.get("result") or {}
        page = result.get("records") or []
        if total is None:
            total = int(result.get("total", len(page)))
        if not page:
            break
        records.extend(page)
        offset += len(page)
        if pause:
            time.sleep(pause)
    return records

def normalize_records(records):
    by_station = {}
    rejected = {"missingRainfall": 0, "invalidDate": 0, "unknownStation": 0}
    seen = set()
    for row in records:
        station = str(row.get("station", "")).strip()
        raw_date = str(row.get("date", "")).strip()
        try:
            day = date.fromisoformat(raw_date).isoformat()
        except ValueError:
            rejected["invalidDate"] += 1
            continue
        if station not in STATIONS:
            rejected["unknownStation"] += 1
            continue
        rain = number(row.get("daily_rainfall_total"))
        if rain is None:
            rejected["missingRainfall"] += 1
            continue
        key = (station, day)
        if key in seen:
            raise ValueError(f"Duplicate NEA station-day row: {station} {day}")
        seen.add(key)
        by_station.setdefault(station, []).append({"validDate": day, "precipitationMm": rain})
    for station in by_station:
        by_station[station].sort(key=lambda x: x["validDate"])
    return by_station, rejected

def contingency(pairs, threshold=1.0):
    hit = miss = false = correct = 0
    errors = []
    for obs, era in pairs:
        ow, ew = obs >= threshold, era >= threshold
        if ow and ew: hit += 1
        elif ow: miss += 1
        elif ew: false += 1
        else: correct += 1
        errors.append(era - obs)
    n = len(errors)
    return {
        "pairedDays": n, "hits": hit, "misses": miss, "falseAlarms": false, "correctDry": correct,
        "POD": hit / (hit + miss) if hit + miss else None,
        "FAR": false / (hit + false) if hit + false else None,
        "CSI": hit / (hit + miss + false) if hit + miss + false else None,
        "MAE_mm": sum(abs(x) for x in errors) / n if n else None,
        "meanBias_mm": sum(errors) / n if n else None,
    }

def build_report(records, era5_path=None):
    by_station, rejected = normalize_records(records)
    era = {}
    if era5_path and Path(era5_path).exists():
        payload = json.loads(Path(era5_path).read_text(encoding="utf-8"))
        era = {d: float(v) for d, v in zip(payload["daily"]["time"], payload["daily"]["precipitationMm"]) if v is not None}
    stations = []
    for name, values in sorted(by_station.items()):
        rain = {x["validDate"]: x["precipitationMm"] for x in values}
        pairs = [(rain[d], era[d]) for d in sorted(set(rain) & set(era))]
        lat, lon, period = STATIONS[name]
        stations.append({
            "stationName": name, "latitude": lat, "longitude": lon,
            "officialRecordPeriod": period, "datasetRecords": len(values),
            "firstDate": values[0]["validDate"], "lastDate": values[-1]["validDate"],
            "coverageWindow": "2009-01-01 through 2017-11-30",
            "era5PairedSameISODate": contingency(pairs),
            "dailyBoundaryStatus": "not-harmonized",
            "status": "diagnostic-only" if pairs else "station-data-only-no-era5-overlap",
        })
    return {
        "schemaVersion": 1, "status": "official-open-data-pilot-not-approved",
        "source": {"agency": "Singapore National Environment Agency",
                   "datasetId": DATASET_ID,
                   "url": f"https://data.gov.sg/datasets/{DATASET_ID}/view",
                   "license": "Singapore Open Data Licence",
                   "datasetPeriod": "2009-01 through 2017-11"},
        "recordCount": len(records), "acceptedStationCount": len(stations),
        "rejectedRows": rejected, "stations": stations,
        "caveats": [
            "This public data.gov.sg dataset covers only 2009-01 through 2017-11; it is not a 1991-2020 archive.",
            "Station coordinates and nominal record periods are from the official MSS station-records PDF and must be checked against station identity in the downloaded dataset.",
            "Daily accumulation cutoff and timestamp convention are not established by this dataset page; same-ISO-date matching is provisional.",
            "Missing rainfall values are excluded, never imputed as zero.",
            "No station approval, forecast correction or engine ingestion is enabled."
        ]
    }

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--output",type=Path,required=True)
    p.add_argument("--era5-file",type=Path)
    p.add_argument("--offline-json",type=Path,help="Use a previously downloaded API response for deterministic tests/replay.")
    a=p.parse_args()
    records=json.loads(a.offline_json.read_text(encoding="utf-8")) if a.offline_json else fetch_records()
    report=build_report(records,a.era5_file)
    a.output.parent.mkdir(parents=True,exist_ok=True)
    a.output.write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({"status":report["status"],"records":report["recordCount"],"stations":report["acceptedStationCount"],"rejectedRows":report["rejectedRows"]},ensure_ascii=False))

if __name__=="__main__": main()
