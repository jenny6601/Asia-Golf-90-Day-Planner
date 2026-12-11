#!/usr/bin/env python3
"""Stage 4-K: download and QA a small ERA5 (not ERA5-Land) Japan sample.

Uses Open-Meteo Historical Weather API's explicit ERA5 model selector.
Raw JSON responses are retained unchanged as workflow artifacts. No forecast
engine, production data, or application files are modified.
"""
from __future__ import annotations

import json
import time
import urllib.parse
import urllib.request
from datetime import date, timedelta
from pathlib import Path

BASE = "https://archive-api.open-meteo.com/v1/archive"
START = date(2020, 1, 1)
END = date(2020, 1, 7)
OUT = Path("stage4k-output")
REGIONS = [
    {"id": "JP-HKD-SAPPORO", "label": "北海道・札幌", "latitude": 43.1039996, "longitude": 141.2091466},
    {"id": "JP-KNT-TOKYO-KANAGAWA", "label": "東京・神奈川", "latitude": 35.695169, "longitude": 139.279074},
    {"id": "JP-KNS-OSAKA-HYOGO", "label": "關西・大阪／神戶", "latitude": 34.826383, "longitude": 135.123729},
    {"id": "JP-KYS-FUKUOKA-SAGA", "label": "九州・福岡／佐賀", "latitude": 33.770453, "longitude": 130.644917},
    {"id": "JP-OKI-MAIN-CENTRAL", "label": "沖繩本島中部", "latitude": 26.455335, "longitude": 127.820344},
]

def fetch(region):
    params = {
        "latitude": region["latitude"],
        "longitude": region["longitude"],
        "start_date": START.isoformat(),
        "end_date": END.isoformat(),
        "hourly": "temperature_2m,precipitation",
        "daily": "temperature_2m_max,temperature_2m_min,precipitation_sum",
        "models": "era5",
        "timezone": "Asia/Tokyo",
        "timeformat": "iso8601",
        "temperature_unit": "celsius",
        "precipitation_unit": "mm",
        "cell_selection": "land",
    }
    url = BASE + "?" + urllib.parse.urlencode(params)
    request = urllib.request.Request(url, headers={"User-Agent": "AsiaGolfClimate-Stage4K/1.0"})
    last_error = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=90) as response:
                payload = response.read()
                return url, json.loads(payload), payload
        except Exception as exc:
            last_error = exc
            if attempt < 3:
                time.sleep(2 ** attempt)
    raise RuntimeError(f"{region['id']}: API request failed: {last_error}")

def expected_dates():
    n = (END - START).days + 1
    return [(START + timedelta(days=i)).isoformat() for i in range(n)]

def validate(region, data):
    errors = []
    expected = expected_dates()
    hourly = data.get("hourly") or {}
    daily = data.get("daily") or {}
    times = hourly.get("time") or []
    temps = hourly.get("temperature_2m") or []
    rain = hourly.get("precipitation") or []
    daily_times = daily.get("time") or []
    if data.get("timezone") != "Asia/Tokyo":
        errors.append(f"timezone mismatch: {data.get('timezone')}")
    if data.get("hourly_units", {}).get("temperature_2m") != "°C":
        errors.append(f"temperature unit mismatch: {data.get('hourly_units')}")
    if data.get("hourly_units", {}).get("precipitation") != "mm":
        errors.append(f"precipitation unit mismatch: {data.get('hourly_units')}")
    if len(times) != len(expected) * 24:
        errors.append(f"hourly timestamp count {len(times)} != {len(expected)*24}")
    if len(temps) != len(times) or any(v is None for v in temps):
        errors.append("temperature array has missing/misaligned values")
    if len(rain) != len(times) or any(v is None for v in rain):
        errors.append("precipitation array has missing/misaligned values")
    if any(v < 0 for v in rain if v is not None):
        errors.append("negative hourly precipitation value")
    if daily_times != expected:
        errors.append(f"daily dates incomplete or unexpected: {daily_times}")
    offset_seconds = data.get("utc_offset_seconds")
    if offset_seconds != 9 * 3600:
        errors.append(f"JST UTC offset metadata mismatch: {offset_seconds}")
    for i, stamp in enumerate(times):
        # Open-Meteo ISO8601 output may omit a numeric suffix when a named
        # timezone is requested; timezone + utc_offset_seconds are authoritative.
        if stamp.endswith("+09:00"):
            pass
        elif "+" in stamp[10:] or stamp.endswith("Z"):
            errors.append(f"timestamp carries an unexpected timezone offset: {stamp}")
            break
        elif data.get("timezone") != "Asia/Tokyo" or offset_seconds != 9 * 3600:
            errors.append(f"timestamp has no explicit offset and JST metadata is invalid: {stamp}")
            break
        if i and times[i] <= times[i-1]:
            errors.append("hourly timestamps are not strictly increasing")
            break
    counts = {d: 0 for d in expected}
    for stamp in times:
        day = stamp[:10]
        if day in counts:
            counts[day] += 1
    bad_days = {d: c for d, c in counts.items() if c != 24}
    if bad_days:
        errors.append(f"JST daily hourly coverage not 24 records: {bad_days}")
    lat, lon = data.get("latitude"), data.get("longitude")
    if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
        errors.append("returned grid coordinates missing")
    else:
        # ERA5 native grid is 0.25 degrees. The returned coordinates, not the
        # requested point, are the authoritative cell location for this sample.
        for axis, value in (("latitude", lat), ("longitude", lon)):
            if abs(value * 4 - round(value * 4)) > 1e-5:
                errors.append(f"returned {axis} {value} is not on a 0.25-degree ERA5 grid")
    daily_rain = daily.get("precipitation_sum") or []
    if len(daily_rain) != len(expected):
        errors.append("daily precipitation accumulation array incomplete")
    hourly_rain_by_day = {d: 0.0 for d in expected}
    for stamp, value in zip(times, rain):
        day = stamp[:10]
        if day in hourly_rain_by_day and value is not None:
            hourly_rain_by_day[day] += value
    accumulation_differences = {}
    if len(daily_rain) == len(expected):
        for day, daily_value in zip(expected, daily_rain):
            if daily_value is None:
                errors.append(f"daily precipitation sum missing for {day}")
            else:
                delta = round(hourly_rain_by_day[day] - daily_value, 3)
                accumulation_differences[day] = delta
                if abs(delta) > 0.1:
                    errors.append(f"hourly-to-daily precipitation accumulation mismatch on {day}: {delta} mm")
    if len(daily.get("temperature_2m_max") or []) != len(expected) or len(daily.get("temperature_2m_min") or []) != len(expected):
        errors.append("daily temperature extrema arrays incomplete")
    return {
        "regionId": region["id"],
        "label": region["label"],
        "requestedPoint": {"latitude": region["latitude"], "longitude": region["longitude"]},
        "returnedGridPoint": {"latitude": lat, "longitude": lon},
        "modelRequested": "era5",
        "timezone": data.get("timezone"),
        "timestampFormat": "ISO8601 local wall time; interpreted as JST by timezone=Asia/Tokyo and utc_offset_seconds=32400",
        "utcOffsetSeconds": data.get("utc_offset_seconds"),
        "hourlyTimestampCount": len(times),
        "hourlyCoverageByJSTDate": counts,
        "hourlyTemperatureUnit": data.get("hourly_units", {}).get("temperature_2m"),
        "hourlyPrecipitationUnit": data.get("hourly_units", {}).get("precipitation"),
        "precipitationSemantics": "hourly precipitation is the preceding-hour sum; daily precipitation_sum is the API daily aggregation",
        "dailyDates": daily_times,
        "hourlyPrecipitationSumByJSTDate": hourly_rain_by_day,
        "hourlyVsDailyPrecipitationDifferenceMm": accumulation_differences,
        "errors": errors,
        "passed": not errors,
    }

def main():
    OUT.mkdir(parents=True, exist_ok=True)
    summary = {
        "stage": "4-K",
        "dataset": "ERA5",
        "provider": "Open-Meteo Historical Weather API",
        "endpoint": BASE,
        "referencePeriod": {"start": START.isoformat(), "end": END.isoformat()},
        "timezone": "Asia/Tokyo",
        "regions": [],
        "activation": {"forecastEngineEnabled": False, "productionChanged": False},
    }
    for region in REGIONS:
        url, data, raw = fetch(region)
        raw_path = OUT / f"{region['id']}.json"
        raw_path.write_bytes(raw)
        qa = validate(region, data)
        qa["requestUrl"] = url
        qa["rawFile"] = raw_path.name
        summary["regions"].append(qa)
        print(json.dumps({"region": region["id"], "passed": qa["passed"], "errors": qa["errors"]}, ensure_ascii=False))
    summary["passedRegionCount"] = sum(x["passed"] for x in summary["regions"])
    summary["totalRegionCount"] = len(REGIONS)
    summary["passed"] = summary["passedRegionCount"] == summary["totalRegionCount"]
    (OUT / "stage4k-qa-summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    if not summary["passed"]:
        raise SystemExit(1)

if __name__ == "__main__":
    main()
