#!/usr/bin/env python3
"""Stage 4-M: batch ERA5 historical-data ingestion QA for active Japan regions.

This is a data-acquisition validation only. It does not write application data,
enable the forecast engine, or deploy any application.
"""
from __future__ import annotations

import json
import os
import time
import urllib.parse
import urllib.request
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GRID_FILE = ROOT / "config/global/era5-grid-points-japan.json"
BASE = "https://archive-api.open-meteo.com/v1/archive"
START = date(2020, 1, 1)
END = date(2020, 1, 7)
BATCH_SIZE = int(os.getenv("BATCH_SIZE", "10"))
BATCH_INDEX = int(os.getenv("BATCH_INDEX", "1"))
OUT = Path("stage4m-output")

def load_regions():
    config = json.loads(GRID_FILE.read_text(encoding="utf-8"))
    points = [p for p in config["points"] if not p.get("forecastExcluded", False)]
    points.sort(key=lambda p: p["subregionId"])
    if len(points) != 36:
        raise RuntimeError(f"Expected 36 active Japan regions, found {len(points)}")
    if any(p.get("weatherIngestionEnabled") is False for p in points):
        raise RuntimeError("An active region is explicitly disabled for weather ingestion")
    return points

def fetch(point):
    rp = point["representativePoint"]
    tz = point["timezone"]
    params = {
        "latitude": rp["latitude"],
        "longitude": rp["longitude"],
        "start_date": START.isoformat(),
        "end_date": END.isoformat(),
        "hourly": "temperature_2m,precipitation",
        "daily": "temperature_2m_max,temperature_2m_min,precipitation_sum",
        "models": "era5",
        "timezone": tz,
        "timeformat": "iso8601",
        "temperature_unit": "celsius",
        "precipitation_unit": "mm",
        "cell_selection": "land",
    }
    url = BASE + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "AsiaGolfClimate-Stage4M/1.0"})
    last_error = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=90) as response:
                raw = response.read()
            return url, json.loads(raw), raw
        except Exception as exc:
            last_error = exc
            if attempt < 3:
                time.sleep(2 ** attempt)
    raise RuntimeError(f"{point['subregionId']}: API request failed: {last_error}")

def validate(point, data):
    errors = []
    tz = point["timezone"]
    expected_dates = [(START + timedelta(days=i)).isoformat() for i in range((END - START).days + 1)]
    hourly = data.get("hourly") or {}
    daily = data.get("daily") or {}
    times = hourly.get("time") or []
    temps = hourly.get("temperature_2m") or []
    rain = hourly.get("precipitation") or []
    daily_times = daily.get("time") or []
    expected_offset = 9 * 3600  # All current Japan clusters use Asia/Tokyo.
    if tz != "Asia/Tokyo":
        errors.append(f"unexpected Japan timezone in registry: {tz}")
    if data.get("timezone") != tz:
        errors.append(f"timezone mismatch: {data.get('timezone')} != {tz}")
    if data.get("utc_offset_seconds") != expected_offset:
        errors.append(f"UTC offset mismatch: {data.get('utc_offset_seconds')}")
    if data.get("hourly_units", {}).get("temperature_2m") != "°C":
        errors.append("hourly temperature unit is not °C")
    if data.get("hourly_units", {}).get("precipitation") != "mm":
        errors.append("hourly precipitation unit is not mm")
    if len(times) != len(expected_dates) * 24:
        errors.append(f"hourly timestamp count {len(times)} != {len(expected_dates)*24}")
    if len(temps) != len(times) or any(v is None for v in temps):
        errors.append("hourly temperature values missing or misaligned")
    if len(rain) != len(times) or any(v is None for v in rain):
        errors.append("hourly precipitation values missing or misaligned")
    if any(v < 0 for v in rain if v is not None):
        errors.append("negative hourly precipitation value")
    if daily_times != expected_dates:
        errors.append("daily dates incomplete or unexpected")
    if len(daily.get("temperature_2m_max") or []) != len(expected_dates):
        errors.append("daily maximum temperature array incomplete")
    if len(daily.get("temperature_2m_min") or []) != len(expected_dates):
        errors.append("daily minimum temperature array incomplete")
    if len(daily.get("precipitation_sum") or []) != len(expected_dates):
        errors.append("daily precipitation array incomplete")
    counts = {d: 0 for d in expected_dates}
    hourly_rain = {d: 0.0 for d in expected_dates}
    for i, stamp in enumerate(times):
        day = stamp[:10]
        if day in counts:
            counts[day] += 1
            if i < len(rain) and rain[i] is not None:
                hourly_rain[day] += rain[i]
        if i and stamp <= times[i - 1]:
            errors.append("hourly timestamps are not strictly increasing")
            break
    if any(v != 24 for v in counts.values()):
        errors.append(f"hourly coverage per local date is not 24: {counts}")
    differences = {}
    daily_rain = daily.get("precipitation_sum") or []
    if len(daily_rain) == len(expected_dates):
        for day, daily_value in zip(expected_dates, daily_rain):
            if daily_value is None:
                errors.append(f"daily precipitation missing on {day}")
            else:
                delta = round(hourly_rain[day] - daily_value, 3)
                differences[day] = delta
                if abs(delta) > 0.1:
                    errors.append(f"hourly/daily precipitation mismatch {day}: {delta} mm")
    lat, lon = data.get("latitude"), data.get("longitude")
    if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
        errors.append("returned ERA5 grid coordinates missing")
    else:
        if abs(lat * 4 - round(lat * 4)) > 1e-5 or abs(lon * 4 - round(lon * 4)) > 1e-5:
            errors.append(f"returned grid is not on 0.25 degree: {lat},{lon}")
    return {
        "regionId": point["subregionId"],
        "timezone": data.get("timezone"),
        "utcOffsetSeconds": data.get("utc_offset_seconds"),
        "modelRequested": "era5",
        "requestedPoint": point["representativePoint"],
        "returnedGridPoint": {"latitude": lat, "longitude": lon},
        "hourlyCount": len(times),
        "dailyDates": daily_times,
        "hourlyCoverageByDate": counts,
        "hourlyVsDailyPrecipitationDifferenceMm": differences,
        "errors": errors,
        "passed": not errors,
    }

def main():
    if BATCH_SIZE < 1 or BATCH_SIZE > 10 or BATCH_INDEX < 1:
        raise SystemExit("BATCH_SIZE must be 1..10 and BATCH_INDEX must be >= 1")
    regions = load_regions()
    start = (BATCH_INDEX - 1) * BATCH_SIZE
    batch = regions[start:start + BATCH_SIZE]
    if not batch:
        raise SystemExit(f"Batch {BATCH_INDEX} is empty; only {len(regions)} active regions")
    OUT.mkdir(parents=True, exist_ok=True)
    report = {
        "stage": "4-M",
        "batchIndex": BATCH_INDEX,
        "batchSize": BATCH_SIZE,
        "batchRegionCount": len(batch),
        "totalActiveJapanRegions": len(regions),
        "excludedRegionIds": ["JP-OKI-YAEYAMA"],
        "dataset": "ERA5",
        "provider": "Open-Meteo Historical Weather API",
        "period": {"start": START.isoformat(), "end": END.isoformat()},
        "timezone": "Asia/Tokyo",
        "forecastEngineEnabled": False,
        "productionChanged": False,
        "regions": [],
    }
    for point in batch:
        region_id = point["subregionId"]
        url, data, raw = fetch(point)
        raw_name = f"{region_id}.json"
        (OUT / raw_name).write_bytes(raw)
        qa = validate(point, data)
        qa["requestUrl"] = url
        qa["rawFile"] = raw_name
        report["regions"].append(qa)
        print(json.dumps({"region": region_id, "passed": qa["passed"], "errors": qa["errors"]}, ensure_ascii=False))
    report["passedRegionCount"] = sum(r["passed"] for r in report["regions"])
    report["passed"] = report["passedRegionCount"] == report["batchRegionCount"]
    (OUT / f"stage4m-batch-{BATCH_INDEX}-qa.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if not report["passed"]:
        raise SystemExit(1)

if __name__ == "__main__":
    main()
