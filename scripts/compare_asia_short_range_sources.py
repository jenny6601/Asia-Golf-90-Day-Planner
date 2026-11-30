#!/usr/bin/env python3
"""Private same-local-timestamp comparison for Open-Meteo, Visual Crossing and Foreca.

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
from pathlib import Path

SOURCE_FILES = {
    "VISUAL_CROSSING": "visual-crossing-80-regions.json",
    "FORECA": "foreca-80-regions-private.json",
    "OPEN_METEO": "open-meteo-80-regions.json",
}
FIELDS = {
    "temperature_c": ("temperature_c", "temperature", "temperature_c"),
    "feels_like_c": ("feels_like_c", "feelsLikeTemp", "feels_like_c"),
    "humidity_pct": ("humidity_pct", "relHumidity", "humidity_pct"),
    "wind_speed_kmh": ("wind_speed_kmh", "windSpeed", "wind_speed_kmh"),
    "wind_gust_kmh": ("wind_gust_kmh", "windGust", "wind_gust_kmh"),
}
PAIRS = [
    ("VISUAL_CROSSING", "FORECA"),
    ("VISUAL_CROSSING", "OPEN_METEO"),
    ("FORECA", "OPEN_METEO"),
]


def numeric(value):
    return isinstance(value, (int, float)) and math.isfinite(value)


def load_source(path: Path):
    doc = json.loads(path.read_text(encoding="utf-8"))
    if (doc.get("expected_regions") != 80
            or doc.get("successful_regions") != 80
            or doc.get("failed_regions") != 0
            or len(doc.get("regions", {})) != 80):
        raise ValueError(f"{path}: expected complete 80-region source artifact")
    return doc


def canonical_local_hour(value):
    """Normalize ISO and 'YYYY-MM-DD HH:MM' stamps without changing local time."""
    stamp = str(value or "").strip()
    if len(stamp) < 16:
        return None
    stamp = stamp.replace(" ", "T", 1)
    stamp = stamp[:16]
    try:
        hour = int(stamp[11:13])
    except (ValueError, IndexError):
        return None
    return stamp if 9 <= hour < 15 else None


def timestamp_map(region, source):
    if source == "VISUAL_CROSSING":
        rows = [hour for day in region.get("days", [])
                for hour in day.get("hours", [])]
    elif source == "FORECA":
        rows = region.get("three_hourly", [])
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
    provider_timezone_aliases = []
    source_index = {"VISUAL_CROSSING": 0, "FORECA": 1, "OPEN_METEO": 2}

    for region_id in sorted(docs[left]["regions"]):
        left_region = docs[left]["regions"][region_id]
        right_region = docs[right]["regions"].get(region_id)
        if right_region is None:
            region_details.append({
                "subregion_id": region_id, "matched_timestamps": 0,
                "status": "missing_region",
            })
            continue

        left_tz, right_tz = left_region.get("timezone"), right_region.get("timezone")
        left_provider_tz = left_region.get("provider_timezone") or left_tz
        right_provider_tz = right_region.get("provider_timezone") or right_tz
        if left_provider_tz != right_provider_tz:
            provider_timezone_aliases.append({
                "subregion_id": region_id,
                "canonical_timezone": left_tz or right_tz,
                "left_provider_timezone": left_provider_tz,
                "right_provider_timezone": right_provider_tz,
            })
        if left_tz and right_tz and left_tz != right_tz:
            timezone_mismatches.append({
                "subregion_id": region_id, "left_timezone": left_tz,
                "right_timezone": right_tz,
            })
            region_details.append({
                "subregion_id": region_id, "matched_timestamps": 0,
                "status": "timezone_mismatch",
            })
            continue

        left_samples = timestamp_map(left_region, left)
        right_samples = timestamp_map(right_region, right)
        common = sorted(set(left_samples) & set(right_samples))
        counts = {}
        for metric, keys in FIELDS.items():
            left_key, right_key = keys[source_index[left]], keys[source_index[right]]
            values = []
            for stamp in common:
                a, b = left_samples[stamp].get(left_key), right_samples[stamp].get(right_key)
                if numeric(a) and numeric(b):
                    pair = (float(a), float(b))
                    values.append(pair)
                    metric_values[metric].append(pair)
            counts[metric] = len(values)
        region_details.append({
            "subregion_id": region_id,
            "timezone": left_tz or right_tz,
            "matched_timestamps": len(common),
            "first_common_timestamp": common[0] if common else None,
            "last_common_timestamp": common[-1] if common else None,
            "matched_dates": sorted({stamp[:10] for stamp in common}),
            "metric_matched_counts": counts,
            "status": "matched" if common else "no_overlap",
        })

    metrics = {}
    for metric, pairs in metric_values.items():
        differences = [a - b for a, b in pairs]
        metrics[metric] = {
            "matched_timestamp_count": len(pairs),
            "mae": round(sum(abs(x) for x in differences) / len(differences), 3) if differences else None,
            "bias_left_minus_right": round(sum(differences) / len(differences), 3) if differences else None,
        }

    overlaps = [row["matched_timestamps"] for row in region_details]
    return {
        "regions_matched": len(region_details),
        "regions_with_overlap": sum(value > 0 for value in overlaps),
        "regions_with_timezone_mismatch": len(timezone_mismatches),
        "matched_timestamp_min": min(overlaps) if overlaps else 0,
        "matched_timestamp_median": sorted(overlaps)[len(overlaps) // 2] if overlaps else 0,
        "matched_timestamp_max": max(overlaps) if overlaps else 0,
        "timezone_mismatches": timezone_mismatches,
        "provider_timezone_aliases": provider_timezone_aliases,
        "metrics": metrics,
        "regions": region_details,
    }


def build_foreca_daytime_precipitation(doc):
    """Map each 3-hour accumulation interval onto local 09:00-15:00.

    A daytime total is emitted only when the returned 3-hour intervals exactly
    tile the full 09:00-15:00 window. For offset-aligned grids that do not match
    the daytime boundaries, retain overlapping interval references and their
    probabilities but do not sum partial/out-of-window accumulations.
    """
    from datetime import datetime, timedelta

    regions = {}
    for region_id, region in sorted(doc.get("regions", {}).items()):
        source_rows = region.get("three_hourly", [])
        intervals = []
        source_hour_counts = defaultdict(int)
        source_times = []
        numeric_rain_rows = 0
        numeric_probability_rows = 0
        for row in source_rows:
            stamp = str(row.get("time") or "").strip().replace(" ", "T", 1)
            if len(stamp) < 16:
                continue
            try:
                interval_end = datetime.strptime(stamp[:16], "%Y-%m-%dT%H:%M")
            except ValueError:
                continue
            interval_start = interval_end - timedelta(hours=3)
            intervals.append((interval_start, interval_end, row))
            source_times.append(stamp[:16])
            source_hour_counts[interval_end.hour] += 1
            numeric_rain_rows += int(numeric(row.get("precipAccum")))
            numeric_probability_rows += int(numeric(row.get("precipProb")))

        daily_rows = []
        if intervals:
            first_date = min(x[0] for x in intervals).date()
            last_date = max(x[1] for x in intervals).date()
            day = first_date
            while day <= last_date:
                window_start = datetime.combine(day, datetime.min.time()).replace(hour=9)
                window_end = datetime.combine(day, datetime.min.time()).replace(hour=15)
                selected = [
                    item for item in intervals
                    if item[0] < window_end and item[1] > window_start
                ]
                selected.sort(key=lambda item: item[0])
                cursor = window_start
                exact_cover = bool(selected)
                for interval_start, interval_end, _row in selected:
                    if interval_start != cursor:
                        exact_cover = False
                    cursor = interval_end
                exact_cover = exact_cover and cursor == window_end

                rain_values = [item[2].get("precipAccum") for item in selected]
                probability_values = [item[2].get("precipProb") for item in selected]
                rain_numeric = bool(selected) and all(numeric(v) for v in rain_values)
                probability_numeric = bool(selected) and all(numeric(v) for v in probability_values)
                rain_available = exact_cover and rain_numeric
                if rain_available:
                    status = "available"
                elif selected and rain_numeric:
                    status = "interval_reference_only"
                else:
                    status = "incomplete"

                daily_rows.append({
                    "local_date": day.isoformat(),
                    "intervals_returned": len(selected),
                    "expected_intervals": 4 if exact_cover else None,
                    "interval_end_times": [item[1].strftime("%H:%M") for item in selected],
                    "interval_start_times": [item[0].strftime("%H:%M") for item in selected],
                    "exact_daytime_coverage": exact_cover,
                    "status": status,
                    "daytime_rainfall_mm": round(sum(rain_values), 1) if rain_available else None,
                    "daytime_three_hour_probability_reference_pct": max(probability_values) if probability_numeric else None,
                    "probability_interpretation": "白天有重疊的三小時區間降雨機率最高值；不是整日事件機率",
                })
                day += timedelta(days=1)

        regions[region_id] = {
            "timezone": region.get("timezone"),
            "temporal_resolution": "3-hourly",
            "daytime_window": "09:00-15:00",
            "aggregation_policy": "Only sum precipitation when 3-hour intervals exactly cover 09:00-15:00; otherwise report overlapping interval references without a daytime total.",
            "source_row_count": len(source_rows),
            "source_first_timestamp": min(source_times) if source_times else None,
            "source_last_timestamp": max(source_times) if source_times else None,
            "source_local_hour_counts": {str(hour): source_hour_counts[hour] for hour in sorted(source_hour_counts)},
            "numeric_precip_accum_rows": numeric_rain_rows,
            "numeric_precip_probability_rows": numeric_probability_rows,
            "days": daily_rows,
        }
    return {
        "provider": doc.get("provider"),
        "generated_at": doc.get("generated_at"),
        "regions": regions,
    }


def build_report(root: str | Path):
    root = Path(root)
    docs = {
        source: load_source(root / filename)
        for source, filename in SOURCE_FILES.items()
    }
    report = {
        "schema_version": 2,
        "scope": "80 regions; local daytime 09:00-15:00 (end exclusive); exact matching timestamps only",
        "interpretation": "Provider agreement only, not forecast accuracy. Temperature, feels-like, humidity and wind are compared at exact shared timestamps; Foreca contributes 3-hourly timestamp samples, not hourly precipitation probabilities.",
        "timestamp_policy": "Normalize timestamp formatting only; keep each region IANA timezone; filter local timestamps [09:00,15:00); compare condition samples only at exact shared timestamps; do not shift timezones or interpolate missing values.",
        "precipitation_amount_comparison": "excluded_pending_accumulation_window_semantics",
        "sources": {
            source: {
                "generated_at": doc.get("generated_at"),
                "successful_regions": doc.get("successful_regions"),
                "expected_regions": doc.get("expected_regions"),
            }
            for source, doc in docs.items()
        },
        "pairs": {},
        "foreca_daytime_precipitation": build_foreca_daytime_precipitation(docs["FORECA"]),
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
            "matched_timestamp_min_median_max": [
                data["matched_timestamp_min"], data["matched_timestamp_median"],
                data["matched_timestamp_max"],
            ],
            "metrics": data["metrics"],
        }
        for name, data in report["pairs"].items()
    }
    print(json.dumps(compact, ensure_ascii=False))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "/tmp/asia-short-range-sources")
