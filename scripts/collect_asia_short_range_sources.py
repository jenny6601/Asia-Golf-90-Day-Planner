#!/usr/bin/env python3
"""Private short-range Open-Meteo/VC/Foreca audit for the 80 Asia regional representative points.

Raw provider payloads stay in the workflow runner's temporary directory and are
never uploaded. Only aggregate agreement metrics are published as a short-lived
workflow artifact. Credentials are read from environment variables.
"""
from __future__ import annotations

import concurrent.futures
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

VC_BASE = "https://weather.visualcrossing.com/VisualCrossingWebServices/rest/services/timeline/"
FORECA_BASE = "https://weatherapi.foreca.net/api/v1/forecast"
VC_ELEMENTS = ",".join([
    "datetime", "temp", "feelslike", "humidity", "precip", "precipprob",
    "windspeed", "windgust", "winddir", "cloudcover", "uvindex", "conditions", "icon"
])


def load_representative_points(path: str | Path) -> list[dict]:
    """Read the canonical eight-country / 80-subregion directory."""
    directory = json.loads(Path(path).read_text(encoding="utf-8"))
    countries = directory.get("countries") if isinstance(directory, dict) else None
    if not isinstance(countries, list):
        raise ValueError("Region directory must contain a countries array")
    points = []
    seen = set()
    for country in countries:
        country_code = country.get("countryCode")
        for region in country.get("subregions", []):
            subregion = region.get("id")
            coords = region.get("candidateCoordinates") or {}
            lat, lon = coords.get("latitude"), coords.get("longitude")
            timezone_name = coords.get("timezone")
            if not subregion or subregion in seen:
                raise ValueError(f"Missing or duplicate representative subregion: {subregion}")
            if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
                raise ValueError(f"Invalid representative coordinates: {subregion}")
            if not timezone_name:
                raise ValueError(f"Missing IANA timezone: {subregion}")
            ZoneInfo(timezone_name)
            if not -90 <= lat <= 90 or not -180 <= lon <= 180:
                raise ValueError(f"Coordinates out of range: {subregion}")
            seen.add(subregion)
            points.append({
                "subregion_id": subregion,
                "country_code": country_code,
                "representative_course_id": region.get("representativeCourseId"),
                "name": region.get("label") or region.get("subregion"),
                "latitude": float(lat),
                "longitude": float(lon),
                "timezone": timezone_name,
            })
    if len(points) != 80:
        raise ValueError(f"Expected exactly 80 representative subregions, found {len(points)}")
    expected = {"JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"}
    actual = {p["country_code"] for p in points}
    if actual != expected:
        raise ValueError(f"Unexpected eight-country coverage: {sorted(actual)}")
    return sorted(points, key=lambda p: p["subregion_id"])

def request_json(url: str, headers: dict | None = None, timeout: int = 60, retries: int = 3) -> dict:
    last_error = None
    for attempt in range(retries):
        req = urllib.request.Request(url, headers={
            "User-Agent": "Asia-Golf-Climate-Short-Range-Audit/1.0",
            "Accept": "application/json",
            **(headers or {}),
        })
        try:
            with urllib.request.urlopen(req, timeout=timeout) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            # Do not include the request URL: it may contain a provider credential.
            last_error = RuntimeError(f"HTTP {exc.code}")
            if exc.code not in (429, 500, 502, 503, 504):
                break
            retry_after = exc.headers.get("Retry-After", "")
            delay = min(int(retry_after), 30) if retry_after.isdigit() else 2 ** attempt
        except Exception as exc:
            last_error = exc
            delay = 2 ** attempt
        if attempt + 1 < retries:
            time.sleep(delay)
    raise RuntimeError(str(last_error))


def fetch_visual_crossing(point: dict, api_key: str, request=request_json) -> dict:
    location = f'{point["latitude"]:.5f},{point["longitude"]:.5f}'
    params = {
        "unitGroup": "metric", "include": "hours", "elements": VC_ELEMENTS,
        "contentType": "json", "key": api_key,
    }
    url = VC_BASE + urllib.parse.quote(location, safe=",") + "?" + urllib.parse.urlencode(params)
    payload = request(url)
    days = payload.get("days") or []
    normalized = []
    for day in days:
        date = day.get("datetime")
        if not date:
            continue
        hours = []
        for hour in day.get("hours") or []:
            clock = str(hour.get("datetime") or "")
            if not clock:
                continue
            hours.append({
                "time_local": f"{date}T{clock[:5]}",
                "temperature_c": hour.get("temp"),
                "feels_like_c": hour.get("feelslike"),
                "precipitation_mm": hour.get("precip"),
                "precipitation_probability_pct": hour.get("precipprob"),
                "humidity_pct": hour.get("humidity"),
                "wind_speed_kmh": hour.get("windspeed"),
                "wind_gust_kmh": hour.get("windgust"),
                "cloud_cover_pct": hour.get("cloudcover"),
                "condition": hour.get("conditions"),
                "icon": hour.get("icon"),
            })
        normalized.append({"date_local": date, "hours": hours})
    count = sum(len(day["hours"]) for day in normalized)
    if len(normalized) < 7 or count < 100:
        raise ValueError(f"VC coverage insufficient: {len(normalized)} dates / {count} hourly rows")
    return {
        "source_id": "VISUAL_CROSSING", "subregion_id": point["subregion_id"],
        "timezone": point["timezone"], "provider_timezone": payload.get("timezone"),
        "resolved_address": payload.get("resolvedAddress"),
        "date_count": len(normalized), "hour_count": count, "days": normalized,
    }


def fetch_foreca(point: dict, api_key: str, request=request_json) -> dict:
    # Foreca coordinate path order is longitude,latitude.
    location = f'{point["longitude"]:.5f},{point["latitude"]:.5f}'
    headers = {"Authorization": f"Bearer {api_key}"}

    def get(endpoint: str, periods: int) -> dict:
        query = urllib.parse.urlencode({
            "periods": periods, "tz": point["timezone"], "tempunit": "C",
            "windunit": "KMH", "dataset": "full", "rounding": 0,
        })
        return request(f"{FORECA_BASE}/{endpoint}/{location}?{query}", headers=headers)

    three_hourly_doc = get("3hourly", 113)
    daily_doc = get("daily", 15)
    three_hourly = three_hourly_doc.get("forecast") or []
    daily = daily_doc.get("forecast") or []
    if len(three_hourly) < 24 or len(daily) < 7:
        raise ValueError(f"Foreca coverage insufficient: {len(three_hourly)} three-hourly / {len(daily)} daily rows")
    return {
        "source_id": "FORECA", "subregion_id": point["subregion_id"],
        "timezone": point["timezone"], "provider_timezone": point["timezone"], "temporal_resolution": "3-hourly",
        "three_hourly_count": len(three_hourly),
        "daily_count": len(daily), "three_hourly": three_hourly, "daily": daily,
    }



def fetch_open_meteo(point: dict, api_key: str = "", request=request_json) -> dict:
    params = urllib.parse.urlencode({
        "latitude": point["latitude"], "longitude": point["longitude"],
        "hourly": ",".join([
            "temperature_2m", "apparent_temperature", "relative_humidity_2m",
            "precipitation_probability", "precipitation", "wind_speed_10m",
            "wind_gusts_10m", "cloud_cover", "weather_code"
        ]),
        "forecast_days": 16, "timezone": point["timezone"],
        "wind_speed_unit": "kmh", "precipitation_unit": "mm",
        "temperature_unit": "celsius"
    })
    payload = request("https://api.open-meteo.com/v1/forecast?" + params)
    hourly = payload.get("hourly") or {}
    times = hourly.get("time") or []
    if len(times) < 100:
        raise ValueError(f"Open-Meteo coverage insufficient: {len(times)} hourly rows")
    rows = []
    for i, stamp in enumerate(times):
        def val(key):
            values = hourly.get(key) or []
            return values[i] if i < len(values) else None
        rows.append({
            "time_local": str(stamp)[:16],
            "temperature_c": val("temperature_2m"),
            "feels_like_c": val("apparent_temperature"),
            "precipitation_mm": val("precipitation"),
            "precipitation_probability_pct": val("precipitation_probability"),
            "humidity_pct": val("relative_humidity_2m"),
            "wind_speed_kmh": val("wind_speed_10m"),
            "wind_gust_kmh": val("wind_gusts_10m"),
            "cloud_cover_pct": val("cloud_cover"),
            "weather_code": val("weather_code")
        })
    return {
        "source_id": "OPEN_METEO", "subregion_id": point["subregion_id"],
        "timezone": point["timezone"], "provider_timezone": payload.get("timezone"),
        "latitude": payload.get("latitude"), "longitude": payload.get("longitude"),
        "hour_count": len(rows), "hourly": rows
    }


def collect(points: list[dict], provider: str, api_key: str, fetcher) -> dict:
    results, errors = {}, []
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        futures = {pool.submit(fetcher, point, api_key): point for point in points}
        for future in concurrent.futures.as_completed(futures):
            point = futures[future]
            try:
                results[point["subregion_id"]] = future.result()
            except Exception as exc:
                errors.append({"subregion_id": point["subregion_id"], "error_type": type(exc).__name__})
    return {
        "schema_version": 1, "provider": provider,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "scope": "eight-countries-80-regional-representative-points",
        "expected_regions": 80, "successful_regions": len(results),
        "failed_regions": len(errors), "regions": results, "errors": sorted(errors, key=lambda x:x["subregion_id"]),
    }


def main() -> None:
    registry = sys.argv[1] if len(sys.argv) > 1 else "config/global/weather-subregions.json"
    output = Path(sys.argv[2] if len(sys.argv) > 2 else "/tmp/asia-short-range-sources")
    providers = os.getenv("ASIA_SHORT_RANGE_PROVIDERS", "visual_crossing,foreca,open_meteo").split(",")
    points = load_representative_points(registry)
    output.mkdir(parents=True, exist_ok=True)
    summaries = []
    for provider in providers:
        provider = provider.strip().lower()
        if provider == "visual_crossing":
            key = os.getenv("VISUAL_CROSSING_API_KEY", "").strip()
            if not key:
                raise SystemExit("VISUAL_CROSSING_API_KEY secret is required")
            report = collect(points, "Visual Crossing Timeline API", key, fetch_visual_crossing)
            filename = "visual-crossing-80-regions.json"
        elif provider == "foreca":
            key = os.getenv("FORECA_API_KEY", "").strip()
            if not key:
                raise SystemExit("FORECA_API_KEY secret is required")
            report = collect(points, "Foreca Point Forecasts API", key, fetch_foreca)
            filename = "foreca-80-regions-private.json"
        elif provider == "open_meteo":
            report = collect(points, "Open-Meteo Forecast API", "", fetch_open_meteo)
            filename = "open-meteo-80-regions.json"
        else:
            raise SystemExit(f"Unsupported provider: {provider}")
        (output / filename).write_text(json.dumps(report, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        summary = {k: report[k] for k in ("provider", "expected_regions", "successful_regions", "failed_regions", "generated_at")}
        summaries.append(summary)
        print(json.dumps(summary, ensure_ascii=False))
    coverage = {
        "schema_version": 1,
        "scope": "eight-countries-80-regional-representative-points",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "providers": summaries,
        "all_providers_complete": all(x["successful_regions"] == 80 and x["failed_regions"] == 0 for x in summaries),
    }
    (output / "summary.json").write_text(json.dumps(summaries, ensure_ascii=False, indent=2), encoding="utf-8")
    (output / "coverage-report.json").write_text(json.dumps(coverage, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"coverage_report": str(output / "coverage-report.json"), "all_providers_complete": coverage["all_providers_complete"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
