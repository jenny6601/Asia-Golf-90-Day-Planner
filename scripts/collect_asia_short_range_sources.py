#!/usr/bin/env python3
"""Private short-range Open-Meteo/VC/Foreca audit for the 80 Asia regional representative points.

Raw provider payloads are written only to a local workflow artifact. Nothing is
published to a public cache. Credentials are read from environment variables.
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
    courses = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(courses, list):
        raise ValueError("Course registry must be a JSON array")
    points = []
    seen = set()
    for course in courses:
        if course.get("regionalRepresentative") is not True:
            continue
        subregion = course.get("regionalSubregionId") or course.get("subregionId")
        point = course.get("regionalClimatePoint") or {}
        lat, lon = point.get("latitude"), point.get("longitude")
        timezone_name = course.get("regionalClimateTimezone") or course.get("timezone")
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
            "country_code": course.get("countryCode"),
            "representative_course_id": course.get("id"),
            "name": course.get("name"),
            "latitude": float(lat),
            "longitude": float(lon),
            "timezone": timezone_name,
        })
    if len(points) != 80:
        raise ValueError(f"Expected exactly 80 representative points, found {len(points)}")
    countries = {p["country_code"] for p in points}
    if countries != {"JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"}:
        raise ValueError(f"Unexpected eight-country coverage: {sorted(countries)}")
    return sorted(points, key=lambda p: p["subregion_id"])


def request_json(url: str, headers: dict | None = None, timeout: int = 20, retries: int = 2) -> dict:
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
            detail = exc.read().decode("utf-8", errors="replace")[:300]
            last_error = RuntimeError(f"HTTP {exc.code}: {detail}")
            if exc.code not in (429, 500, 502, 503, 504):
                break
            retry_after = exc.headers.get("Retry-After", "")
            delay = min(int(retry_after), 30) if retry_after.isdigit() else min(16, 2 ** (attempt + 1))
        except Exception as exc:
            last_error = exc
            delay = min(16, 2 ** (attempt + 1))
        if attempt + 1 < retries:
            time.sleep(delay)
    raise RuntimeError(str(last_error))



def normalize_provider_timezone(provider_timezone: str | None, requested_timezone: str, dates=None) -> tuple[str, bool]:
    """Canonicalize IANA aliases only when their UTC offsets match over the forecast horizon."""
    if not provider_timezone:
        return requested_timezone, False
    if provider_timezone == requested_timezone:
        return requested_timezone, False
    provider_zone = ZoneInfo(provider_timezone)
    requested_zone = ZoneInfo(requested_timezone)
    date_values = [str(value)[:10] for value in (dates or []) if value]
    if not date_values:
        date_values = [datetime.now(requested_zone).date().isoformat()]
    for value in date_values[:16]:
        try:
            local_noon = datetime.fromisoformat(value + "T12:00:00")
        except ValueError:
            continue
        if provider_zone.utcoffset(local_noon) != requested_zone.utcoffset(local_noon):
            return provider_timezone, False
    return requested_timezone, True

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
                "humidity_pct": numeric_or_none(hour.get("humidity")),
                "wind_speed_kmh": hour.get("windspeed"),
                "wind_gust_kmh": hour.get("windgust"),
                "cloud_cover_pct": numeric_or_none(hour.get("cloudcover")),
                "condition": hour.get("conditions"),
                "icon": hour.get("icon"),
            })
        normalized.append({"date_local": date, "hours": hours})
    count = sum(len(day["hours"]) for day in normalized)
    if count == 0:
        raise ValueError("VC returned no usable hourly rows")
    # Partial dates/hours are retained. Other providers may fill the gaps.
    provider_timezone = payload.get("timezone") or point["timezone"]
    timezone, timezone_alias_normalized = normalize_provider_timezone(
        provider_timezone, point["timezone"], [day.get("datetime") for day in days]
    )
    return {
        "source_id": "VISUAL_CROSSING", "subregion_id": point["subregion_id"],
        "timezone": timezone, "provider_timezone": provider_timezone,
        "timezone_alias_normalized": timezone_alias_normalized,
        "resolved_address": payload.get("resolvedAddress"),
        "date_count": len(normalized), "hour_count": count,
        "coverage_status": "complete" if len(normalized) >= 7 and count >= 100 else "partial",
        "days": normalized,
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

    hourly, daily = [], []
    endpoint_errors = {}
    try:
        hourly_doc = get("hourly", 169)
        hourly = hourly_doc.get("forecast") or []
    except Exception as exc:
        endpoint_errors["hourly"] = str(exc)
    try:
        daily_doc = get("daily", 15)
        daily = daily_doc.get("forecast") or []
    except Exception as exc:
        endpoint_errors["daily"] = str(exc)
    if not hourly and not daily:
        raise ValueError("Foreca returned no usable hourly or daily rows: " + json.dumps(endpoint_errors, ensure_ascii=False))
    return {
        "source_id": "FORECA", "subregion_id": point["subregion_id"],
        "timezone": point["timezone"], "provider_timezone": point["timezone"],
        "timezone_alias_normalized": False, "hourly_count": len(hourly),
        "daily_count": len(daily),
        "coverage_status": "complete" if len(hourly) >= 48 and len(daily) >= 7 else "partial",
        "endpoint_errors": endpoint_errors, "hourly": hourly, "daily": daily,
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
    if not times:
        raise ValueError("Open-Meteo returned no hourly rows")
    # Retain short responses and field-level nulls; do not discard a region.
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
    provider_timezone = payload.get("timezone") or point["timezone"]
    timezone, timezone_alias_normalized = normalize_provider_timezone(
        provider_timezone, point["timezone"], times
    )
    return {
        "source_id": "OPEN_METEO", "subregion_id": point["subregion_id"],
        "timezone": timezone, "provider_timezone": provider_timezone,
        "timezone_alias_normalized": timezone_alias_normalized,
        "latitude": payload.get("latitude"), "longitude": payload.get("longitude"),
        "hour_count": len(rows),
        "coverage_status": "complete" if len(rows) >= 100 else "partial",
        "hourly": rows
    }



def fetch_weatherapi(point: dict, api_key: str, request=request_json) -> dict:
    params = urllib.parse.urlencode({
        "key": api_key, "q": f'{point["latitude"]:.5f},{point["longitude"]:.5f}',
        "days": 14, "aqi": "no", "alerts": "no",
    })
    payload = request("https://api.weatherapi.com/v1/forecast.json?" + params)
    location = payload.get("location") or {}
    forecast_days = (payload.get("forecast") or {}).get("forecastday") or []
    rows = []
    for day in forecast_days:
        for hour in day.get("hour") or []:
            stamp = str(hour.get("time") or "")[:16]
            if not stamp:
                continue
            condition = hour.get("condition") or {}
            rows.append({
                "time_local": stamp, "temperature_c": hour.get("temp_c"),
                "feels_like_c": hour.get("feelslike_c"),
                "precipitation_mm": hour.get("precip_mm"),
                "precipitation_probability_pct": hour.get("chance_of_rain"),
                "humidity_pct": hour.get("humidity"), "cloud_cover_pct": hour.get("cloud"),
                "snowfall_cm": hour.get("snow_cm"), "weather_code": condition.get("code"),
                "condition": condition.get("text"),
            })
    if not rows:
        raise ValueError("WeatherAPI returned no hourly forecast rows")
    provider_timezone = location.get("tz_id") or point["timezone"]
    timezone_name, alias = normalize_provider_timezone(
        provider_timezone, point["timezone"], [x["time_local"] for x in rows]
    )
    return {
        "source_id": "WEATHERAPI", "subregion_id": point["subregion_id"],
        "timezone": timezone_name, "provider_timezone": provider_timezone,
        "timezone_alias_normalized": alias, "hour_count": len(rows),
        "coverage_status": "complete" if len(rows) >= 100 else "partial", "hourly": rows,
    }


def fetch_openweather(point: dict, api_key: str, request=request_json) -> dict:
    params = urllib.parse.urlencode({
        "lat": point["latitude"], "lon": point["longitude"],
        "appid": api_key, "units": "metric",
    })
    payload = request("https://api.openweathermap.org/data/2.5/forecast?" + params)
    rows = []
    for item in payload.get("list") or []:
        stamp_epoch = item.get("dt")
        if not isinstance(stamp_epoch, (int, float)):
            continue
        local = datetime.fromtimestamp(stamp_epoch, timezone.utc).astimezone(ZoneInfo(point["timezone"]))
        main = item.get("main") or {}
        rain = item.get("rain") or {}
        snow = item.get("snow") or {}
        weather = (item.get("weather") or [{}])[0]
        rows.append({
            "time_local": local.strftime("%Y-%m-%dT%H:%M"),
            "temperature_c": main.get("temp"), "feels_like_c": main.get("feels_like"),
            "precipitation_mm": rain.get("3h"), "precipitation_probability_pct":
                round(float(item["pop"]) * 100, 1) if isinstance(item.get("pop"), (int, float)) else None,
            "humidity_pct": main.get("humidity"), "cloud_cover_pct": (item.get("clouds") or {}).get("all"),
            "snowfall_mm_3h": snow.get("3h"), "weather_code": weather.get("id"),
            "condition": weather.get("description"),
        })
    if not rows:
        raise ValueError("OpenWeather returned no forecast rows")
    return {
        "source_id": "OPENWEATHER", "subregion_id": point["subregion_id"],
        "timezone": point["timezone"], "provider_timezone": point["timezone"],
        "timezone_alias_normalized": False, "hour_count": len(rows),
        "native_interval_hours": 3, "coverage_status": "complete" if len(rows) >= 32 else "partial",
        "hourly": rows,
    }


def fetch_xweather(point: dict, credentials: dict, request=request_json) -> dict:
    location = f'{point["latitude"]:.5f},{point["longitude"]:.5f}'
    params = urllib.parse.urlencode({
        "client_id": credentials["client_id"], "client_secret": credentials["client_secret"],
        "filter": "1hr",
    })
    payload = request("https://data.api.xweather.com/forecasts/" + urllib.parse.quote(location, safe=",") + "?" + params)
    response = (payload.get("response") or [{}])[0]
    rows = []
    for period in response.get("periods") or []:
        stamp = str(period.get("dateTimeISO") or period.get("validTime") or "")
        if len(stamp) < 16:
            continue
        rows.append({
            "time_local": stamp[:16], "temperature_c": period.get("tempC"),
            "feels_like_c": period.get("feelslikeC"),
            "precipitation_mm": period.get("precipMM"),
            "precipitation_probability_pct": period.get("pop"),
            "humidity_pct": period.get("humidity"), "cloud_cover_pct": period.get("sky"),
            "snowfall_cm": period.get("snowCM"), "condition": period.get("weatherPrimary"),
            "weather_code": period.get("weatherPrimaryCoded"),
        })
    if not rows:
        raise ValueError("Xweather returned no forecast periods")
    provider_timezone = (response.get("profile") or {}).get("tz") or point["timezone"]
    timezone_name, alias = normalize_provider_timezone(
        provider_timezone, point["timezone"], [x["time_local"] for x in rows]
    )
    return {
        "source_id": "XWEATHER", "subregion_id": point["subregion_id"],
        "timezone": timezone_name, "provider_timezone": provider_timezone,
        "timezone_alias_normalized": alias, "hour_count": len(rows),
        "coverage_status": "complete" if len(rows) >= 100 else "partial", "hourly": rows,
    }



def numeric_or_none(value):
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def fetch_world_weather_online(point: dict, api_key: str, request=request_json) -> dict:
    params = urllib.parse.urlencode({
        "key": api_key, "q": f'{point["latitude"]:.5f},{point["longitude"]:.5f}',
        "format": "json", "num_of_days": 14, "tp": 1,
        "aqi": "no", "alerts": "no", "includelocation": "yes",
    })
    payload = request("https://api.worldweatheronline.com/premium/v1/weather.ashx?" + params)
    data = payload.get("data") or {}
    rows = []
    for day in data.get("weather") or []:
        date = str(day.get("date") or "")
        for hour in day.get("hourly") or []:
            raw_time = str(hour.get("time") or "0").zfill(4)
            try:
                clock = f"{int(raw_time[:-2] or '0'):02d}:{int(raw_time[-2:]):02d}"
            except ValueError:
                continue
            condition = hour.get("weatherDesc") or [{}]
            rows.append({
                "time_local": f"{date}T{clock}", "temperature_c": numeric_or_none(hour.get("tempC")),
                "feels_like_c": numeric_or_none(hour.get("FeelsLikeC")),
                "precipitation_mm": numeric_or_none(hour.get("precipMM")),
                "precipitation_probability_pct": numeric_or_none(hour.get("chanceofrain")),
                "humidity_pct": numeric_or_none(hour.get("humidity")), "cloud_cover_pct": numeric_or_none(hour.get("cloudcover")),
                "snowfall_cm": numeric_or_none(hour.get("snow")),
                "weather_code": hour.get("weatherCode"),
                "condition": condition[0].get("value") if condition else None,
            })
    if not rows:
        raise ValueError("World Weather Online returned no hourly forecast rows")
    return {
        "source_id": "WORLD_WEATHER_ONLINE", "subregion_id": point["subregion_id"],
        "timezone": point["timezone"], "provider_timezone": point["timezone"],
        "timezone_alias_normalized": False, "hour_count": len(rows),
        "coverage_status": "complete" if len(rows) >= 100 else "partial", "hourly": rows,
    }

def collect(points: list[dict], provider: str, api_key: str, fetcher, max_workers: int = 3, retry_rounds: int = 0) -> dict:
    results, errors = {}, {}

    def fetch_batch(batch: list[dict], workers: int) -> None:
        completed = 0
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            futures = {pool.submit(fetcher, point, api_key): point for point in batch}
            for future in concurrent.futures.as_completed(futures):
                point = futures[future]
                region_id = point["subregion_id"]
                try:
                    results[region_id] = future.result()
                    errors.pop(region_id, None)
                except Exception as exc:
                    errors[region_id] = str(exc)
                completed += 1
                if completed % 10 == 0 or completed == len(batch):
                    print(json.dumps({
                        "provider": provider,
                        "batch_completed_regions": completed,
                        "batch_total_regions": len(batch),
                        "successful_regions_so_far": len(results),
                        "failed_regions_so_far": len(errors),
                        "event": "regional_collection_progress",
                    }, ensure_ascii=False), flush=True)

    fetch_batch(points, max_workers)
    for retry_round in range(retry_rounds):
        failed_points = [point for point in points if point["subregion_id"] in errors]
        if not failed_points:
            break
        time.sleep(2 ** (retry_round + 1))
        fetch_batch(failed_points, min(2, max_workers))

    error_rows = [{"subregion_id": region_id, "error": error} for region_id, error in errors.items()]
    return {
        "schema_version": 1, "provider": provider,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "scope": "eight-countries-80-regional-representative-points",
        "expected_regions": 80, "expected_region_ids": [p["subregion_id"] for p in points], "successful_regions": len(results),
        "failed_regions": len(error_rows), "regions": results,
        "errors": sorted(error_rows, key=lambda x:x["subregion_id"]),
    }


def unavailable_report(points: list[dict], provider: str, reason: str) -> dict:
    return {
        "schema_version": 1, "provider": provider,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "scope": "eight-countries-80-regional-representative-points",
        "expected_regions": 80, "expected_region_ids": [p["subregion_id"] for p in points],
        "successful_regions": 0, "failed_regions": 80, "regions": {},
        "errors": [{"subregion_id": p["subregion_id"], "error": reason} for p in points],
        "provider_status": "credential_unavailable",
    }


def main() -> None:
    registry = sys.argv[1] if len(sys.argv) > 1 else "config/global/courses.json"
    output = Path(sys.argv[2] if len(sys.argv) > 2 else "/tmp/asia-short-range-sources")
    providers = os.getenv("ASIA_SHORT_RANGE_PROVIDERS", "visual_crossing,foreca,open_meteo,weatherapi,openweather,xweather,world_weather_online").split(",")
    points = load_representative_points(registry)
    output.mkdir(parents=True, exist_ok=True)
    summaries = []
    for provider in providers:
        provider = provider.strip().lower()
        if provider == "visual_crossing":
            key = os.getenv("VISUAL_CROSSING_API_KEY", "").strip()
            report = collect(points, "Visual Crossing Timeline API", key, fetch_visual_crossing) if key else unavailable_report(points, "Visual Crossing Timeline API", "VISUAL_CROSSING_API_KEY secret is not configured")
            filename = "visual-crossing-80-regions.json"
        elif provider == "foreca":
            key = os.getenv("FORECA_API_KEY", "").strip()
            report = collect(points, "Foreca Point Forecasts API", key, fetch_foreca) if key else unavailable_report(points, "Foreca Point Forecasts API", "FORECA_API_KEY secret is not configured")
            filename = "foreca-80-regions-private.json"
        elif provider == "open_meteo":
            report = collect(points, "Open-Meteo Forecast API", "", fetch_open_meteo, max_workers=2, retry_rounds=2)
            filename = "open-meteo-80-regions.json"
        elif provider == "weatherapi":
            key = os.getenv("WEATHERAPI_KEY", "").strip()
            report = collect(points, "WeatherAPI Forecast API", key, fetch_weatherapi) if key else unavailable_report(points, "WeatherAPI Forecast API", "WEATHERAPI_KEY secret is not configured")
            filename = "weatherapi-80-regions-private.json"
        elif provider == "openweather":
            key = os.getenv("OPENWEATHER_API_KEY", "").strip()
            report = collect(points, "OpenWeather 5-day / 3-hour Forecast API", key, fetch_openweather) if key else unavailable_report(points, "OpenWeather 5-day / 3-hour Forecast API", "OPENWEATHER_API_KEY secret is not configured")
            filename = "openweather-80-regions-private.json"
        elif provider == "xweather":
            client_id = (os.getenv("XWEATHER_CLIENT_ID") or os.getenv("XWEATHER_ID") or "").strip()
            client_secret = (os.getenv("XWEATHER_CLIENT_SECRET") or os.getenv("XWEATHER_SECRET") or "").strip()
            if client_id and client_secret:
                report = collect(points, "Xweather Forecast API", {"client_id": client_id, "client_secret": client_secret}, fetch_xweather)
            else:
                report = unavailable_report(points, "Xweather Forecast API", "XWEATHER_CLIENT_ID or XWEATHER_CLIENT_SECRET secret is not configured")
            filename = "xweather-80-regions-private.json"
        elif provider == "world_weather_online":
            key = (os.getenv("WORLD_WEATHER_ONLINE_API_KEY") or os.getenv("WORLD_WEATHER_ONLINE_SECRET_KEY") or "").strip()
            report = collect(points, "World Weather Online Local Weather API", key, fetch_world_weather_online) if key else unavailable_report(points, "World Weather Online Local Weather API", "WORLD_WEATHER_ONLINE_API_KEY secret is not configured")
            filename = "world-weather-online-80-regions-private.json"
        else:
            raise SystemExit(f"Unsupported provider: {provider}")
        (output / filename).write_text(json.dumps(report, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        summary = {k: report.get(k) for k in ("provider", "expected_regions", "successful_regions", "failed_regions", "generated_at", "provider_status")}
        summary["coverage_pct"] = round(100 * report["successful_regions"] / 80, 1)
        summaries.append(summary)
        print(json.dumps(summary, ensure_ascii=False))
        if report["successful_regions"] == 0:
            print(json.dumps({"provider": provider, "warning": "no usable regional records; other sources remain available"}, ensure_ascii=False))
    (output / "summary.json").write_text(json.dumps(summaries, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
