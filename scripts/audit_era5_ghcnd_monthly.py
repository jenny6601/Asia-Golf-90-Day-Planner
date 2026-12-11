#!/usr/bin/env python3
"""Stage 4-D: audit GHCN PRCP completeness and ERA5 agreement by year/month.

Diagnostic only. Same ISO-date pairing is retained; observation-day cutoffs are
not harmonized because the public GHCN station inventory does not encode them.
"""
from __future__ import annotations
import argparse
import calendar
import json
import math
from collections import defaultdict
from datetime import date
from pathlib import Path


def parse_prcp(path: Path, station_id: str) -> tuple[dict[str, float], dict]:
    values: dict[str, float] = {}
    counts = {"validDays": 0, "missingDays": 0, "qualityFlaggedDays": 0, "traceDays": 0, "duplicateDates": 0}
    for line in path.read_text(encoding="ascii", errors="replace").splitlines():
        if len(line) < 21 or line[:11] != station_id or line[17:21] != "PRCP":
            continue
        try:
            year, month = int(line[11:15]), int(line[15:17])
        except ValueError:
            continue
        if year < 1991 or year > 2020:\n            continue\n        payload = line[21:]
        for day in range(1, min(31, len(payload) // 8) + 1):
            cell = payload[(day - 1) * 8: day * 8]
            if len(cell) != 8:
                continue
            try:
                date(year, month, day)
                raw = int(cell[:5])
            except ValueError:
                continue
            key = f"{year:04d}-{month:02d}-{day:02d}"
            if key in values:
                counts["duplicateDates"] += 1
            if raw == -9999:
                counts["missingDays"] += 1
                continue
            if cell[6].strip():
                counts["qualityFlaggedDays"] += 1
                continue
            if cell[5] == "T":
                counts["traceDays"] += 1
            values[key] = max(0.0, raw / 10.0)
            counts["validDays"] += 1
    return values, counts


def metric(pairs: list[tuple[float, float]], threshold: float = 1.0) -> dict:
    if not pairs:
        return {"pairedDays": 0, "status": "no-overlap"}
    hits = sum(o >= threshold and e >= threshold for o, e in pairs)
    misses = sum(o >= threshold and e < threshold for o, e in pairs)
    false = sum(o < threshold and e >= threshold for o, e in pairs)
    errors = [e - o for o, e in pairs]
    n = len(errors)
    return {
        "pairedDays": n,
        "observedWetDays": sum(o >= threshold for o, _ in pairs),
        "era5WetDays": sum(e >= threshold for _, e in pairs),
        "POD": hits / (hits + misses) if hits + misses else None,
        "FAR": false / (hits + false) if hits + false else None,
        "CSI": hits / (hits + misses + false) if hits + misses + false else None,
        "meanBiasMm": sum(errors) / n,
        "MAE_mm": sum(abs(x) for x in errors) / n,
        "RMSE_mm": math.sqrt(sum(x * x for x in errors) / n),
        "status": "diagnostic-only"
    }


def expected_month_days(year: int, month: int) -> int:
    return calendar.monthrange(year, month)[1]


def analyze_region(region_id: str, station_id: str, era5_dir: Path, ghcnd_dir: Path,
                   quality: dict, candidates: dict, threshold: float = 1.0) -> dict:
    station = next((s for s in quality.get("stations", [])
                    if s.get("subregionId") == region_id and s.get("stationId") == station_id), None)
    if station is None:
        return {"regionId": region_id, "stationId": station_id, "status": "station-region-audit-row-missing"}
    archive_path = era5_dir / f"{region_id}.json"
    dly_path = ghcnd_dir / f"{station_id}.dly"
    if not archive_path.exists() or not dly_path.exists():
        return {"regionId": region_id, "stationId": station_id, "status": "input-missing"}
    archive = json.loads(archive_path.read_text(encoding="utf-8"))
    dates = archive["daily"]["time"]
    rain = archive["daily"]["precipitationMm"]
    if len(dates) != len(rain):
        raise ValueError(f"{region_id}: ERA5 date and precipitation lengths differ")
    observed, counts = parse_prcp(dly_path, station_id)
    era_by_date = {d: float(v) for d, v in zip(dates, rain) if v is not None}
    paired = [(observed[d], era_by_date[d]) for d in observed if d in era_by_date]
    years = sorted({d[:4] for d in dates})
    annual = []
    for year_s in years:
        year = int(year_s)
        year_pairs = [(o, e) for d, (o, e) in zip(
            [d for d in dates if d in observed and d in era_by_date],
            [(observed[d], era_by_date[d]) for d in dates if d in observed and d in era_by_date]
        ) if d.startswith(year_s)]
        valid = sum(1 for d in observed if d.startswith(year_s))
        expected = 366 if calendar.isleap(year) else 365
        annual.append({"year": year, "validDays": valid,
                       "coveragePct": round(valid / expected * 100, 2),
                       "scores": metric(year_pairs, threshold)})
    monthly = []
    for month in range(1, 13):
        month_pairs = [(observed[d], era_by_date[d]) for d in observed
                       if d in era_by_date and int(d[5:7]) == month]
        valid = sum(1 for d in observed if int(d[5:7]) == month)
        expected = sum(expected_month_days(y, month) for y in range(1991, 2021))
        monthly.append({
            "month": month,
            "validDays": valid,
            "expectedDays1991_2020": expected,
            "coveragePct": round(valid / expected * 100, 2) if expected else None,
            "scores": metric(month_pairs, threshold)
        })
    candidate = candidates.get((region_id, station_id), {})
    return {
        "regionId": region_id,
        "stationId": station_id,
        "stationName": station.get("stationName"),
        "distanceKm": station.get("distanceKm"),
        "qualityTier": station.get("qualityTier"),
        "PRCPCoverageAuditPct": station.get("elementCoveragePct", {}).get("PRCP"),
        "stationCoordinates": {
            "latitude": candidate.get("latitude"),
            "longitude": candidate.get("longitude"),
            "elevationM": candidate.get("elevationM")
        },
        "status": "diagnostic-only",
        "period": {"start": dates[0], "end": dates[-1]},
        "wetThresholdMm": threshold,
        "recordCounts": counts,
        "pairedOverall": metric(paired, threshold),
        "annual": annual,
        "monthly": monthly,
        "dailyBoundaryStatus": "not-harmonized",
        "caveats": [
            "GHCN PRCP daily accumulation cutoff is not supplied by the station inventory; ISO-date matching is not a verified same-24-hour comparison.",
            "A single station may not represent the full golf-course cluster.",
            "Missing and quality-flagged PRCP records are excluded; no imputation is performed.",
            "Trace precipitation is retained as a valid zero-mm observation and counted separately.",
            "Station quality tier is a completeness screen, not station approval."
        ]
    }


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--era5-dir", type=Path, required=True)
    p.add_argument("--ghcnd-dir", type=Path, required=True)
    p.add_argument("--quality-file", type=Path, required=True)
    p.add_argument("--candidate-file", type=Path, required=True)
    p.add_argument("--station-map", type=Path, required=True)
    p.add_argument("--regions", nargs="+", required=True)
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--wet-threshold-mm", type=float, default=1.0)
    a = p.parse_args()
    quality = json.loads(a.quality_file.read_text(encoding="utf-8"))
    candidate_data = json.loads(a.candidate_file.read_text(encoding="utf-8"))
    candidate_map = {}
    for region in candidate_data.get("regions", []):
        for item in region.get("nearestCandidates", []):
            candidate_map[(region["subregionId"], item["stationId"])] = item
    overrides = json.loads(a.station_map.read_text(encoding="utf-8"))
    region_map = {r["subregionId"]: r for r in quality.get("regions", [])}
    reports = []
    for region_id in a.regions:
        region = region_map.get(region_id)
        if not region or not region.get("bestCandidate"):
            reports.append({"regionId": region_id, "status": "no-baseline-station"})
            continue
        station_ids = [region["bestCandidate"]["stationId"]]
        if region_id in overrides:
            station_ids.append(overrides[region_id])
        for station_id in dict.fromkeys(station_ids):
            reports.append(analyze_region(region_id, station_id, a.era5_dir, a.ghcnd_dir,
                                           quality, candidate_map, a.wet_threshold_mm))
    result = {
        "schemaVersion": 1,
        "status": "diagnostic-only",
        "source": "ERA5 daily archive and NOAA GHCN-Daily PRCP",
        "period": "1991-2020",
        "method": "same ISO calendar date; no station observation-day cutoff harmonization",
        "regions": reports
    }
    a.output.parent.mkdir(parents=True, exist_ok=True)
    a.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"regions": len(reports), "stationsWithResults": sum(x.get("status") == "diagnostic-only" for x in reports)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
