#!/usr/bin/env python3
"""Build a sanitized public three-provider forecast document from private collector files."""
from __future__ import annotations
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

FILES = {
    "visual_crossing": "visual-crossing-80-regions.json",
    "foreca": "foreca-80-regions-private.json",
    "open_meteo": "open-meteo-80-regions.json",
}
PROVIDER_LABELS = {
    "visual_crossing": "Visual Crossing",
    "foreca": "Foreca",
    "open_meteo": "Open-Meteo",
}
METRICS = (
    "temperature_c", "feels_like_c", "precipitation_mm",
    "precipitation_probability_pct", "humidity_pct",
    "wind_speed_kmh", "wind_gust_kmh", "cloud_cover_pct",
    "condition", "icon", "weather_code",
)

def local_hour(stamp):
    text = str(stamp or "").replace(" ", "T", 1)
    if len(text) < 16 or text[11:13].isdigit() is False:
        return None
    hour = int(text[11:13])
    return hour if 9 <= hour < 15 else None

def safe_hour(row, time_key):
    item = {"time_local": str(row.get(time_key) or "")[:16]}
    for key in METRICS:
        item[key] = row.get(key)
    return item

def normalize_region(provider, source):
    result = {
        "timezone": source.get("timezone"),
        "provider_timezone": source.get("provider_timezone"),
        "generated_at": None,
    }
    if provider == "visual_crossing":
        rows = [h for day in source.get("days", []) for h in day.get("hours", [])]
        result["temporal_resolution"] = "hourly"
        result["hourly"] = [safe_hour(row, "time_local") for row in rows
                            if local_hour(row.get("time_local")) is not None]
    elif provider == "open_meteo":
        rows = source.get("hourly", [])
        result["temporal_resolution"] = "hourly"
        result["hourly"] = [safe_hour(row, "time_local") for row in rows
                            if local_hour(row.get("time_local")) is not None]
    else:
        # Preserve Foreca's native 3-hour accumulation periods. Do not relabel
        # them as hourly values or divide an interval amount into hourly estimates.
        result["temporal_resolution"] = "3-hourly"
        intervals = []
        for row in source.get("three_hourly", []):
            item = {
                "time_local": str(row.get("time") or "")[:25],
                "interval_hours": 3,
                "temperature_c": row.get("temperature"),
                "feels_like_c": row.get("feelsLikeTemp"),
                "precipitation_mm": row.get("precipAccum"),
                "precipitation_probability_pct": row.get("precipProb"),
                "humidity_pct": row.get("relHumidity"),
                "wind_speed_kmh": row.get("windSpeed"),
                "wind_gust_kmh": row.get("windGust"),
                "condition": row.get("symbolPhrase") or row.get("symbol"),
            }
            intervals.append(item)
        result["three_hourly"] = intervals
        # Only public, display-oriented daily fields; omit provider metadata and URLs.
        daily = []
        for row in source.get("daily", []):
            daily.append({
                "date_local": str(row.get("time") or row.get("date") or "")[:10],
                "minimum_temperature_c": row.get("minTemp"),
                "maximum_temperature_c": row.get("maxTemp"),
                "precipitation_probability_pct": row.get("precipProb"),
                "precipitation_mm": row.get("precipAccum"),
                "condition": row.get("symbolPhrase") or row.get("symbol"),
            })
        result["daily"] = daily
    return result

def build(root: Path):
    docs = {}
    for provider, filename in FILES.items():
        doc = json.loads((root / filename).read_text(encoding="utf-8"))
        if (doc.get("expected_regions") != 80 or doc.get("successful_regions") != 80
                or doc.get("failed_regions") != 0 or len(doc.get("regions", {})) != 80):
            raise ValueError(f"{provider}: publishing blocked; provider must cover all 80 regions")
        docs[provider] = doc
    region_ids = set(docs["open_meteo"]["regions"])
    if any(set(doc["regions"]) != region_ids for doc in docs.values()):
        raise ValueError("Provider region sets differ; publishing blocked")
    regions = {}
    for region_id in sorted(region_ids):
        providers = {}
        for provider, doc in docs.items():
            normalized = normalize_region(provider, doc["regions"][region_id])
            normalized["generated_at"] = doc.get("generated_at")
            providers[provider] = normalized
        regions[region_id] = {"providers": providers}
    return {
        "schema_version": 1,
        "scope": "eight-countries-80-regional-representative-points",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "daytime_window_local": {"start": "09:00", "end": "15:00", "end_exclusive": True},
        "region_count": len(regions),
        "provider_order": ["visual_crossing", "foreca", "open_meteo"],
        "providers": {key: {"label": PROVIDER_LABELS[key],
                            "generated_at": doc.get("generated_at"),
                            "successful_regions": doc.get("successful_regions")}
                      for key, doc in docs.items()},
        "regions": regions,
        "data_policy": {
            "missing_values": "null or omitted; never filled with zero or another provider",
            "hourly_window": "local timestamps 09:00 through 14:00 inclusive",
            "foreca_precipitation": "native three-hour accumulation intervals; never converted to hourly values"
        }
    }

def main():
    source = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/asia-short-range-sources")
    destination = Path(sys.argv[2] if len(sys.argv) > 2 else "/tmp/asia-public-data/short-range-80-regions.json")
    document = build(source)
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(document, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(json.dumps({"published_document": str(destination), "regions": document["region_count"],
                      "providers": list(document["providers"])}, ensure_ascii=False))

if __name__ == "__main__":
    main()
