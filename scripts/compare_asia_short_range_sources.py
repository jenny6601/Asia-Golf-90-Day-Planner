#!/usr/bin/env python3
"""Private same-local-hour comparison for Open-Meteo and six independent forecast providers.

This measures inter-provider agreement, not forecast accuracy. Precipitation
amounts are excluded until provider accumulation-window semantics are verified.
Only exact overlapping local wall-clock hours are compared; missing values are
never filled, shifted, or treated as zero.
"""
from __future__ import annotations

import json
import math
import sys
from collections import defaultdict
from itertools import combinations
from pathlib import Path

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
    "feels_like_c": ("feels_like_c", "feelsLikeTemp", "feels_like_c", "feels_like_c", "feels_like_c", "feels_like_c", "feels_like_c"),
    "humidity_pct": ("humidity_pct", "relHumidity", "humidity_pct", "humidity_pct", "humidity_pct", "humidity_pct", "humidity_pct"),
    "wind_speed_kmh": ("wind_speed_kmh", "windSpeed", "wind_speed_kmh", "wind_speed_kmh", "wind_speed_kmh", "wind_speed_kmh", "wind_speed_kmh"),
    "wind_gust_kmh": ("wind_gust_kmh", "windGust", "wind_gust_kmh", "wind_gust_kmh", "wind_gust_kmh", "wind_gust_kmh", "wind_gust_kmh"),
    "precipitation_probability_pct": ("precipitation_probability_pct", "precipProb", "precipitation_probability_pct", "precipitation_probability_pct", "precipitation_probability_pct", "precipitation_probability_pct", "precipitation_probability_pct"),
}
PAIRS = list(combinations(SOURCE_ORDER, 2))


def numeric(value):
    return isinstance(value, (int, float)) and math.isfinite(value)


def load_source(path: Path):
    doc = json.loads(path.read_text(encoding="utf-8"))
    expected_ids = doc.get("expected_region_ids") or []
    regions = doc.get("regions") or {}
    if doc.get("expected_regions") != 80:
        raise ValueError(f"{path}: expected 80-region registry")
    if expected_ids and (len(expected_ids) != 80 or len(set(expected_ids)) != 80):
        raise ValueError(f"{path}: invalid expected_region_ids registry")
    if doc.get("successful_regions") != len(regions):
        raise ValueError(f"{path}: successful_regions does not match returned region records")
    if doc.get("failed_regions") != 80 - len(regions):
        raise ValueError(f"{path}: failed_regions does not match missing region records")
    if expected_ids and not set(regions).issubset(set(expected_ids)):
        raise ValueError(f"{path}: unexpected region IDs in partial source artifact")
    # Partial provider coverage is valid. The report retains missing regions;
    # comparisons use only exact matching region/hour/field values.
    return doc


def canonical_local_hour(value):
    """Normalize ISO and 'YYYY-MM-DD HH:MM' stamps without changing local time."""
    stamp = str(value or "").strip()
    if len(stamp) < 16:
        return None
    stamp = stamp.replace(" ", "T", 1)
    return stamp[:16]


def hourly_map(region, source):
    if source == "VISUAL_CROSSING":
        rows = [hour for day in region.get("days", [])
                for hour in day.get("hours", [])]
    else:
        rows = region.get("hourly", [])
    result = {}
    for row in rows:
        stamp = canonical_local_hour(row.get("time_local") or row.get("time"))
        if stamp:
            result[stamp] = row
    return result


def compare_pair(left, right, docs):
    metric_values = defaultdict(list)
    region_details = []
    timezone_mismatches = []
    source_index = {source: index for index, source in enumerate(SOURCE_ORDER)}

    for region_id in sorted(set(docs[left]["regions"]) | set(docs[right]["regions"])):
        left_region = docs[left]["regions"].get(region_id)
        right_region = docs[right]["regions"].get(region_id)
        if left_region is None or right_region is None:
            region_details.append({
                "subregion_id": region_id, "matched_hours": 0,
                "status": "missing_left_region" if left_region is None else "missing_right_region",
            })
            continue

        left_tz, right_tz = left_region.get("timezone"), right_region.get("timezone")
        if left_tz and right_tz and left_tz != right_tz:
            timezone_mismatches.append({
                "subregion_id": region_id, "left_timezone": left_tz,
                "right_timezone": right_tz,
            })
            region_details.append({
                "subregion_id": region_id, "matched_hours": 0,
                "status": "timezone_mismatch",
            })
            continue

        left_hours = hourly_map(left_region, left)
        right_hours = hourly_map(right_region, right)
        common = sorted(set(left_hours) & set(right_hours))
        counts = {}
        for metric, keys in FIELDS.items():
            left_key, right_key = keys[source_index[left]], keys[source_index[right]]
            values = []
            for stamp in common:
                a, b = left_hours[stamp].get(left_key), right_hours[stamp].get(right_key)
                if numeric(a) and numeric(b):
                    pair = (float(a), float(b))
                    values.append(pair)
                    metric_values[metric].append(pair)
            counts[metric] = len(values)
        region_details.append({
            "subregion_id": region_id,
            "timezone": left_tz or right_tz,
            "matched_hours": len(common),
            "first_common_hour": common[0] if common else None,
            "last_common_hour": common[-1] if common else None,
            "matched_dates": sorted({stamp[:10] for stamp in common}),
            "metric_matched_counts": counts,
            "status": "matched" if common else "no_overlap",
        })

    metrics = {}
    for metric, pairs in metric_values.items():
        differences = [a - b for a, b in pairs]
        metrics[metric] = {
            "matched_hour_count": len(pairs),
            "mae": round(sum(abs(x) for x in differences) / len(differences), 3) if differences else None,
            "bias_left_minus_right": round(sum(differences) / len(differences), 3) if differences else None,
        }

    overlaps = [row["matched_hours"] for row in region_details]
    return {
        "regions_matched": len(region_details),
        "regions_with_overlap": sum(value > 0 for value in overlaps),
        "regions_with_timezone_mismatch": len(timezone_mismatches),
        "matched_hour_min": min(overlaps) if overlaps else 0,
        "matched_hour_median": sorted(overlaps)[len(overlaps) // 2] if overlaps else 0,
        "matched_hour_max": max(overlaps) if overlaps else 0,
        "timezone_mismatches": timezone_mismatches,
        "metrics": metrics,
        "regions": region_details,
    }


def build_report(root: str | Path):
    root = Path(root)
    docs = {
        source: load_source(root / filename)
        for source, filename in SOURCE_FILES.items()
    }
    report = {
        "schema_version": 3,
        "scope": "80 regions; up to seven providers; exact same local wall-clock-hour inter-provider agreement",
        "interpretation": "Provider agreement only; not verification against observations or forecast skill.",
        "timestamp_policy": "Normalize timestamp formatting and canonicalize provider IANA timezone aliases only when UTC offsets match across the forecast horizon; never shift wall-clock timestamps or merge different UTC offsets.",
        "precipitation_amount_comparison": "excluded_pending_accumulation_window_semantics",
        "sources": {
            source: {
                "generated_at": doc.get("generated_at"),
                "successful_regions": doc.get("successful_regions"),
                "failed_regions": doc.get("failed_regions"),
                "expected_regions": doc.get("expected_regions"),
                "coverage_pct": round(100 * doc.get("successful_regions", 0) / 80, 1),
            }
            for source, doc in docs.items()
        },
        "pairs": {},
        "region_count": 80,
    }
    for left, right in PAIRS:
        report["pairs"][left + "_vs_" + right] = compare_pair(left, right, docs)
    return report


def main(root):
    root = Path(root)
    report = build_report(root)
    output = root / "three-source-agreement-report.json"
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    compact = {
        name: {
            "regions_with_overlap": data["regions_with_overlap"],
            "timezone_mismatches": data["regions_with_timezone_mismatch"],
            "matched_hour_min_median_max": [
                data["matched_hour_min"], data["matched_hour_median"],
                data["matched_hour_max"],
            ],
            "metrics": data["metrics"],
        }
        for name, data in report["pairs"].items()
    }
    print(json.dumps(compact, ensure_ascii=False))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "/tmp/asia-short-range-sources")
