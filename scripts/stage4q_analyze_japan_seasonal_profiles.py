#!/usr/bin/env python3
"""Stage 4-Q: summarize four representative ERA5 seasonal weeks for Japan.

Descriptive sample analysis only. These 7-day windows are not climate normals
and are not forecasts. No application data or production files are modified.
"""
from __future__ import annotations

import csv
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GRID_FILE = ROOT / "config/global/era5-grid-points-japan.json"
INPUT = Path("stage4o-artifacts")
OUT = Path("stage4q-output")
SEASONS = ("winter", "spring", "summer", "autumn")
EXPECTED_REGIONS = 36
EXPECTED_SAMPLES = EXPECTED_REGIONS * len(SEASONS)
GOLF_HOURS = set(range(9, 16))  # 09:00–15:00 local time, inclusive
WET_DAY_MM = 1.0
GOLF_WINDOW_RAIN_MM = 0.1


def percentile(values: list[float], pct: float) -> float:
    ordered = sorted(values)
    if not ordered:
        raise ValueError("percentile requires values")
    position = (len(ordered) - 1) * pct
    lower = math.floor(position)
    upper = math.ceil(position)
    if lower == upper:
        return round(ordered[lower], 3)
    weight = position - lower
    return round(ordered[lower] * (1 - weight) + ordered[upper] * weight, 3)


def mean(values: list[float]) -> float:
    return round(sum(values) / len(values), 3) if values else None


def load_active_regions() -> list[str]:
    config = json.loads(GRID_FILE.read_text(encoding="utf-8"))
    regions = sorted(
        p["subregionId"] for p in config["points"]
        if not p.get("forecastExcluded", False)
    )
    if len(regions) != EXPECTED_REGIONS or len(set(regions)) != EXPECTED_REGIONS:
        raise RuntimeError(f"Expected {EXPECTED_REGIONS} unique active regions; found {len(regions)}")
    return regions


def analyze_sample(region: str, season: str, path: Path) -> dict:
    data = json.loads(path.read_text(encoding="utf-8"))
    hourly = data.get("hourly") or {}
    daily = data.get("daily") or {}
    times = hourly.get("time") or []
    temps = hourly.get("temperature_2m") or []
    hourly_rain = hourly.get("precipitation") or []
    dates = daily.get("time") or []
    daily_rain = daily.get("precipitation_sum") or []
    daily_max = daily.get("temperature_2m_max") or []
    daily_min = daily.get("temperature_2m_min") or []

    errors = []
    if data.get("timezone") != "Asia/Tokyo" or data.get("utc_offset_seconds") != 32400:
        errors.append("timezone metadata mismatch")
    if len(times) != 168 or len(temps) != 168 or len(hourly_rain) != 168:
        errors.append("hourly series must contain 168 aligned values")
    if len(dates) != 7 or len(daily_rain) != 7 or len(daily_max) != 7 or len(daily_min) != 7:
        errors.append("daily series must contain 7 aligned values")
    if any(v is None for v in temps + hourly_rain + daily_rain + daily_max + daily_min):
        errors.append("null values found")
    if any(v < 0 for v in hourly_rain + daily_rain):
        errors.append("negative precipitation found")
    if errors:
        raise RuntimeError(f"{region}/{season}: " + "; ".join(errors))

    golf_temp_by_day: dict[str, list[float]] = {day: [] for day in dates}
    golf_rain_by_day: dict[str, float] = {day: 0.0 for day in dates}
    for stamp, temp, rain in zip(times, temps, hourly_rain):
        day, hour_text = stamp.split("T", 1)
        hour = int(hour_text[:2])
        if day in golf_temp_by_day and hour in GOLF_HOURS:
            golf_temp_by_day[day].append(float(temp))
            golf_rain_by_day[day] += float(rain)

    golf_temp_daily = [mean(v) for v in golf_temp_by_day.values()]
    if any(v is None for v in golf_temp_daily) or any(len(v) != len(GOLF_HOURS) for v in golf_temp_by_day.values()):
        raise RuntimeError(f"{region}/{season}: incomplete 09:00–15:00 hourly coverage")

    rain_values = [float(v) for v in daily_rain]
    wet_days = sum(v > WET_DAY_MM for v in rain_values)
    golf_rain_values = [round(v, 3) for v in golf_rain_by_day.values()]
    golf_rain_days = sum(v > GOLF_WINDOW_RAIN_MM for v in golf_rain_values)
    tmax_values = [float(v) for v in daily_max]
    tmin_values = [float(v) for v in daily_min]
    golf_temp_values = [float(v) for v in golf_temp_daily]

    return {
        "regionId": region,
        "season": season,
        "samplePeriod": {"start": dates[0], "end": dates[-1], "days": len(dates)},
        "rainfall": {
            "dailyMeanMm": mean(rain_values),
            "dailyMedianMm": percentile(rain_values, 0.5),
            "dailyP90Mm": percentile(rain_values, 0.9),
            "dailyMaxMm": round(max(rain_values), 3),
            "wetDayThresholdMm": WET_DAY_MM,
            "wetDayCount": wet_days,
            "wetDayRate": round(wet_days / len(rain_values), 3),
            "golfWindowHoursLocal": "09:00-15:00",
            "golfWindowMeanRainMm": mean(golf_rain_values),
            "golfWindowRainDayCount": golf_rain_days,
        },
        "temperature": {
            "dailyMaxMeanC": mean(tmax_values),
            "dailyMinMeanC": mean(tmin_values),
            "golfWindowHoursLocal": "09:00-15:00",
            "golfWindowMeanC": mean(golf_temp_values),
            "golfWindowMinDailyMeanC": round(min(golf_temp_values), 3),
            "golfWindowMaxDailyMeanC": round(max(golf_temp_values), 3),
        },
        "source": "ERA5",
        "timezone": "Asia/Tokyo",
        "passed": True,
    }


def main() -> None:
    regions = load_active_regions()
    expected = {(region, season) for region in regions for season in SEASONS}
    files = sorted(INPUT.glob("*__*.json"))
    samples = []
    observed = set()
    for path in files:
        stem = path.stem
        if "__" not in stem:
            continue
        region, season = stem.rsplit("__", 1)
        if season not in SEASONS:
            continue
        key = (region, season)
        if key in observed:
            raise RuntimeError(f"Duplicate raw sample: {region}/{season}")
        observed.add(key)
        if key not in expected:
            raise RuntimeError(f"Unexpected raw sample: {region}/{season}")
        samples.append(analyze_sample(region, season, path))

    missing = sorted(f"{r}/{s}" for r, s in expected - observed)
    if missing or len(samples) != EXPECTED_SAMPLES:
        raise RuntimeError(f"Expected {EXPECTED_SAMPLES} samples; found {len(samples)}; missing={missing[:12]}")

    samples.sort(key=lambda x: (x["regionId"], SEASONS.index(x["season"])))
    region_profiles = []
    for region in regions:
        region_samples = [x for x in samples if x["regionId"] == region]
        if {x["season"] for x in region_samples} != set(SEASONS):
            raise RuntimeError(f"{region}: not all four seasons are present")
        region_profiles.append({
            "regionId": region,
            "seasonProfiles": region_samples,
        })

    summary = {
        "stage": "4-Q",
        "sourceStage": "4-O",
        "dataset": "ERA5",
        "provider": "Open-Meteo Historical Weather API",
        "activeRegionCount": len(regions),
        "expectedRegionSeasonSamples": EXPECTED_SAMPLES,
        "observedRegionSeasonSamples": len(samples),
        "seasonCounts": {s: sum(x["season"] == s for x in samples) for s in SEASONS},
        "sampleWindowDays": 7,
        "sampleYears": [2020],
        "interpretation": "Representative 2020 seasonal-week samples only; not long-term climate normals and not forecasts.",
        "golfWindowLocal": "09:00-15:00",
        "rainfallWetDayThresholdMm": WET_DAY_MM,
        "golfWindowRainDayThresholdMm": GOLF_WINDOW_RAIN_MM,
        "includedFactors": ["precipitation", "temperature"],
        "excludedFactors": ["wind", "dew point"],
        "forecastEngineEnabled": False,
        "productionChanged": False,
        "passed": True,
        "regionProfiles": region_profiles,
    }

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "stage4q-japan-seasonal-profiles.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    csv_path = OUT / "stage4q-japan-region-season-summary.csv"
    columns = [
        "regionId", "season", "sampleStart", "sampleEnd",
        "dailyMeanRainMm", "dailyMedianRainMm", "dailyP90RainMm",
        "dailyMaxRainMm", "wetDayCount", "wetDayRate",
        "golfWindowMeanRainMm", "golfWindowRainDayCount",
        "dailyMaxMeanC", "dailyMinMeanC", "golfWindowMeanC",
        "golfWindowMinDailyMeanC", "golfWindowMaxDailyMeanC",
    ]
    with csv_path.open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=columns)
        writer.writeheader()
        for item in samples:
            rain = item["rainfall"]
            temp = item["temperature"]
            writer.writerow({
                "regionId": item["regionId"], "season": item["season"],
                "sampleStart": item["samplePeriod"]["start"],
                "sampleEnd": item["samplePeriod"]["end"],
                "dailyMeanRainMm": rain["dailyMeanMm"],
                "dailyMedianRainMm": rain["dailyMedianMm"],
                "dailyP90RainMm": rain["dailyP90Mm"],
                "dailyMaxRainMm": rain["dailyMaxMm"],
                "wetDayCount": rain["wetDayCount"], "wetDayRate": rain["wetDayRate"],
                "golfWindowMeanRainMm": rain["golfWindowMeanRainMm"],
                "golfWindowRainDayCount": rain["golfWindowRainDayCount"],
                "dailyMaxMeanC": temp["dailyMaxMeanC"],
                "dailyMinMeanC": temp["dailyMinMeanC"],
                "golfWindowMeanC": temp["golfWindowMeanC"],
                "golfWindowMinDailyMeanC": temp["golfWindowMinDailyMeanC"],
                "golfWindowMaxDailyMeanC": temp["golfWindowMaxDailyMeanC"],
            })
    print(json.dumps({
        "stage": "4-Q", "activeRegionCount": len(regions),
        "expectedSamples": EXPECTED_SAMPLES, "observedSamples": len(samples),
        "seasonCounts": summary["seasonCounts"], "passed": True,
        "forecastEngineEnabled": False, "productionChanged": False,
        "outputs": [str(OUT / "stage4q-japan-seasonal-profiles.json"), str(csv_path)],
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

# Stage 4-Q workflow trigger marker: development-only analysis.
