#!/usr/bin/env python3
"""Compare regional ERA5 daily archives with independent NOAA GHCN-Daily gauges.

This is a diagnostic comparison only. It never bias-corrects ERA5, approves a
station, or enables forecast ingestion. GHCN PRCP/TMAX/TMIN values are stored
in tenths of their respective units and are converted to mm/degC here.
"""
from __future__ import annotations
import argparse
import datetime as dt
import json
import math
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

START = dt.date(1991, 1, 1)
END = dt.date(2020, 12, 31)
BASE = "https://www.ncei.noaa.gov/pub/data/ghcn/daily/all/"
TIERS = {"robust": 0, "acceptable": 1, "limited": 2, "unusable": 3}


def parse_dly(text):
    """Return valid unflagged daily observations keyed by ISO date."""
    rows = {}
    for line in text.splitlines():
        if len(line) < 269:
            continue
        element = line[17:21]
        if element not in {"PRCP", "TMAX", "TMIN"}:
            continue
        try:
            year, month = int(line[11:15]), int(line[15:17])
        except ValueError:
            continue
        if year < START.year or year > END.year:
            continue
        for day in range(1, 32):
            pos = 21 + (day - 1) * 8
            chunk = line[pos:pos + 8]
            if len(chunk) != 8:
                continue
            try:
                date = dt.date(year, month, day)
                raw = int(chunk[:5])
            except ValueError:
                continue
            if date < START or date > END or raw == -9999 or chunk[6:7].strip():
                continue
            # GHCN-Daily stores PRCP, TMAX and TMIN in tenths of mm/degC.
            value = raw / 10.0
            if element == "PRCP" and chunk[5:6] == "T":
                value = 0.0  # trace precipitation; retained as a wet-day miss at 1 mm
            rows.setdefault(date.isoformat(), {})[element] = value
    return rows


def contingency(pairs, threshold=1.0):
    hit = miss = false_alarm = correct_dry = 0
    for model, obs in pairs:
        m, o = model >= threshold, obs >= threshold
        if m and o: hit += 1
        elif o: miss += 1
        elif m: false_alarm += 1
        else: correct_dry += 1
    total = hit + miss + false_alarm
    return {
        "thresholdMm": threshold, "hit": hit, "miss": miss,
        "falseAlarm": false_alarm, "correctDry": correct_dry,
        "POD": round(hit / (hit + miss), 4) if hit + miss else None,
        "FAR": round(false_alarm / (hit + false_alarm), 4) if hit + false_alarm else None,
        "CSI": round(hit / total, 4) if total else None,
        "frequencyBias": round((hit + false_alarm) / (hit + miss), 4) if hit + miss else None,
    }


def numeric_metrics(pairs):
    if not pairs:
        return {"pairedDays": 0, "meanObservedMm": None, "meanEra5Mm": None,
                "MAE": None, "RMSE": None, "biasEra5MinusGaugeMm": None}
    errors = [m - o for m, o in pairs]
    return {
        "pairedDays": len(pairs),
        "meanObservedMm": round(sum(o for _, o in pairs) / len(pairs), 3),
        "meanEra5Mm": round(sum(m for m, _ in pairs) / len(pairs), 3),
        "MAE": round(sum(abs(x) for x in errors) / len(errors), 3),
        "RMSE": round(math.sqrt(sum(x*x for x in errors) / len(errors)), 3),
        "biasEra5MinusGaugeMm": round(sum(errors) / len(errors), 3),
    }


def fetch_station(station_id, timeout=90):
    request = urllib.request.Request(BASE + station_id + ".dly",
        headers={"User-Agent": "Asia-Golf-Climate-ERA5-Validation/1.0"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read().decode("ascii", errors="replace")


def compare_region(region, station, era5_archive, gauge_rows, minimum_pairs=365):
    daily = era5_archive["daily"]
    era5 = {day: value for day, value in zip(daily["time"], daily["precipitationMm"])}
    pairs = [(float(era5[day]), float(row["PRCP"]))
             for day, row in gauge_rows.items()
             if day in era5 and era5[day] is not None and "PRCP" in row]
    monthly = {}
    for model, obs, day in (
        (float(era5[d]), float(gauge_rows[d]["PRCP"]), d)
        for d in sorted(set(era5) & set(gauge_rows))
        if era5[d] is not None and "PRCP" in gauge_rows[d]
    ):
        month = day[5:7]
        monthly.setdefault(month, []).append((model, obs))
    metrics = numeric_metrics(pairs)
    station_distance = station.get("distanceKm")
    issues = []
    if len(pairs) < minimum_pairs:
        issues.append("insufficient_paired_rain_days")
    if station_distance is not None and station_distance > 75:
        issues.append("station_more_than_75km_from_region_reference")
    tier = station.get("qualityTier", "unknown")
    if tier not in {"robust", "acceptable"}:
        issues.append("station_30_year_record_quality_below_acceptable")
    return {
        "regionId": region, "countryCode": station.get("countryCode"),
        "stationId": station["stationId"], "stationName": station.get("stationName"),
        "stationDistanceKm": station_distance, "stationRecordQualityTier": tier,
        "rainfall": metrics, "wetDayDetectionAt1mm": contingency(pairs, 1.0),
        "monthly": {m: {"rainfall": numeric_metrics(v),
                        "wetDayDetectionAt1mm": contingency(v, 1.0)}
                    for m, v in sorted(monthly.items())},
        "status": "diagnostic-comparison-available" if not issues else "comparison-limited",
        "issues": issues,
        "stationApproved": False, "weatherIngestionEnabled": False,
    }


def build_report(quality, archive_dir, downloader=fetch_station, workers=6,
                 minimum_pairs=365, region_filter=None):
    quality_by_region = {x["subregionId"]: x for x in quality.get("regions", [])}
    manifest_path = archive_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    completed = set(manifest.get("completedRegionIds", []))
    selected = sorted(region_filter or quality_by_region.keys())
    results, failures = [], []
    jobs = []
    for region_id in selected:
        if region_id not in completed:
            failures.append({"regionId": region_id, "reason": "ERA5_archive_not_complete"})
            continue
        region_quality = quality_by_region.get(region_id)
        if not region_quality:
            failures.append({"regionId": region_id, "reason": "no_station_quality_candidates"})
            continue
        station = region_quality["bestCandidate"]
        if station.get("qualityTier") == "unusable":
            failures.append({"regionId": region_id, "reason": "no_usable_station_record"})
            continue
        archive = json.loads((archive_dir / (region_id + ".json")).read_text(encoding="utf-8"))
        jobs.append((region_id, station, archive))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(downloader, station["stationId"]): (region, station, archive)
                   for region, station, archive in jobs}
        for future in as_completed(futures):
            region, station, archive = futures[future]
            try:
                gauge_rows = parse_dly(future.result())
                results.append(compare_region(region, station, archive, gauge_rows, minimum_pairs))
            except Exception as exc:
                failures.append({"regionId": region, "stationId": station["stationId"],
                                 "reason": "station_download_or_parse_failed", "detail": str(exc)[:240]})
    results.sort(key=lambda x: x["regionId"])
    return {
        "schemaVersion": 1,
        "status": "diagnostic-only-no-bias-correction-no-ingestion",
        "era5Source": "Open-Meteo Historical Weather API / ERA5 reanalysis",
        "gaugeSource": "NOAA GHCN-Daily",
        "referencePeriod": {"start": START.isoformat(), "end": END.isoformat()},
        "wetDayThresholdMm": 1.0,
        "rules": [
            "Only valid, unflagged GHCN PRCP observations are paired; missing and quality-flagged values are excluded.",
            "Station local observation dates are paired as supplied; reporting-day offsets require a separate station-specific review.",
            "No imputation, station approval, bias correction, or forecast ingestion is performed.",
            "ERA5 archive must be complete for a region before comparison."
        ],
        "summary": {
            "requestedRegions": len(selected), "comparedRegions": len(results),
            "comparisonLimitedRegions": sum(x["status"] != "diagnostic-comparison-available" for x in results),
            "failedOrUnavailableRegions": len(failures),
            "meanPairedDays": round(sum(x["rainfall"]["pairedDays"] for x in results) / len(results), 1) if results else 0,
            "stationApproved": 0, "weatherIngestionEnabled": 0
        },
        "regions": results, "failures": failures
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--quality", type=Path, default=Path("data/observation-stations/ghcnd-daily-record-quality-1991-2020.json"))
    ap.add_argument("--archive-dir", type=Path, default=Path("public/data/long-range/analog-daily-history"))
    ap.add_argument("--output", type=Path, default=Path("data/observation-stations/era5-ghcnd-rainfall-validation-1991-2020.json"))
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--minimum-pairs", type=int, default=365)
    ap.add_argument("--regions", nargs="*")
    args = ap.parse_args()
    quality = json.loads(args.quality.read_text(encoding="utf-8"))
    report = build_report(quality, args.archive_dir, workers=args.workers,
                          minimum_pairs=args.minimum_pairs,
                          region_filter=set(args.regions) if args.regions else None)
    report["generatedAtUtc"] = dt.datetime.now(dt.timezone.utc).isoformat()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report["summary"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
