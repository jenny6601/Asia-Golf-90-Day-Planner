#!/usr/bin/env python3
"""Stage 4-P: aggregate Stage 4-O seasonal ERA5 batch reports.

This is cross-batch coverage/integrity QA only. It does not enable forecasting,
write application data, or deploy the application.
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GRID_FILE = ROOT / "config/global/era5-grid-points-japan.json"
INPUT = Path("stage4o-artifacts")
OUT = Path("stage4p-output")
EXPECTED_BATCHES = {1, 2, 3, 4}
EXPECTED_SEASONS = {"winter", "spring", "summer", "autumn"}
EXPECTED_REGIONS = 36


def load_expected_regions():
    config = json.loads(GRID_FILE.read_text(encoding="utf-8"))
    active = sorted(
        p["subregionId"]
        for p in config["points"]
        if not p.get("forecastExcluded", False)
    )
    if len(active) != EXPECTED_REGIONS or len(set(active)) != EXPECTED_REGIONS:
        raise RuntimeError(
            f"Registry must contain exactly {EXPECTED_REGIONS} unique active regions; "
            f"found {len(active)}"
        )
    return active


def main():
    expected_regions = load_expected_regions()
    errors = []
    batch_reports = []
    for batch_index in sorted(EXPECTED_BATCHES):
        path = INPUT / f"stage4o-batch-{batch_index}-qa.json"
        if not path.exists():
            errors.append(f"missing batch report: {path.name}")
            continue
        report = json.loads(path.read_text(encoding="utf-8"))
        if report.get("stage") != "4-O":
            errors.append(f"{path.name}: unexpected stage marker")
        if report.get("batchIndex") != batch_index:
            errors.append(f"{path.name}: batch index mismatch")
        if report.get("dataset") != "ERA5":
            errors.append(f"{path.name}: dataset is not ERA5")
        if report.get("timezone") != "Asia/Tokyo":
            errors.append(f"{path.name}: timezone is not Asia/Tokyo")
        if report.get("forecastEngineEnabled") is not False:
            errors.append(f"{path.name}: forecast engine must remain disabled")
        if report.get("productionChanged") is not False:
            errors.append(f"{path.name}: production must remain unchanged")
        if report.get("passed") is not True:
            errors.append(f"{path.name}: batch report did not pass")
        batch_reports.append(report)

    observed_regions = []
    observed_region_seasons = []
    season_counts = {season: 0 for season in EXPECTED_SEASONS}
    for report in batch_reports:
        results = report.get("regionSeasonResults") or []
        if len(results) != (EXPECTED_REGIONS // 4) * len(EXPECTED_SEASONS):
            errors.append(
                f"batch {report.get('batchIndex')}: expected 9 regions x 4 seasons "
                f"(36 samples), found {len(results)} samples"
            )
        per_region = {}
        for item in results:
            region = item.get("regionId")
            season = item.get("season")
            if not region or season not in EXPECTED_SEASONS:
                errors.append(f"invalid region/season record: {region}/{season}")
                continue
            observed_region_seasons.append((region, season))
            season_counts[season] += 1
            per_region.setdefault(region, set()).add(season)
            if item.get("passed") is not True:
                errors.append(f"sample failed: {region}/{season}")
            if item.get("modelRequested") != "era5":
                errors.append(f"sample did not explicitly request ERA5: {region}/{season}")
            if item.get("timezone") != "Asia/Tokyo":
                errors.append(f"sample timezone mismatch: {region}/{season}")
            if item.get("hourlyCount") != 168:
                errors.append(f"sample hourly count mismatch: {region}/{season}")
            if len(item.get("dailyDates") or []) != 7:
                errors.append(f"sample daily coverage mismatch: {region}/{season}")
            if item.get("errors"):
                errors.append(f"sample has QA errors: {region}/{season}")
        observed_regions.extend(per_region.keys())
        for region, seasons in per_region.items():
            if seasons != EXPECTED_SEASONS:
                errors.append(
                    f"{region}: expected all four seasons, found {sorted(seasons)}"
                )

    unique_regions = sorted(set(observed_regions))
    duplicates = sorted(
        region for region in set(observed_regions)
        if observed_regions.count(region) > 1
    )
    missing_regions = sorted(set(expected_regions) - set(unique_regions))
    unexpected_regions = sorted(set(unique_regions) - set(expected_regions))
    duplicate_samples = sorted(
        f"{region}/{season}"
        for region, season in set(observed_region_seasons)
        if observed_region_seasons.count((region, season)) > 1
    )
    expected_samples = {
        (region, season)
        for region in expected_regions
        for season in EXPECTED_SEASONS
    }
    observed_samples = set(observed_region_seasons)
    missing_samples = sorted(
        f"{region}/{season}" for region, season in expected_samples - observed_samples
    )
    unexpected_samples = sorted(
        f"{region}/{season}" for region, season in observed_samples - expected_samples
    )

    if len(batch_reports) != len(EXPECTED_BATCHES):
        errors.append("not all four batch reports were loaded")
    if unique_regions != expected_regions:
        errors.append("observed region coverage does not exactly match active registry")
    if duplicates:
        errors.append(f"duplicate region IDs across batches: {duplicates}")
    if missing_regions:
        errors.append(f"missing active regions: {missing_regions}")
    if unexpected_regions:
        errors.append(f"unexpected region IDs: {unexpected_regions}")
    if duplicate_samples:
        errors.append(f"duplicate region-season samples: {duplicate_samples}")
    if missing_samples:
        errors.append(f"missing region-season samples: {missing_samples}")
    if unexpected_samples:
        errors.append(f"unexpected region-season samples: {unexpected_samples}")
    if any(count != EXPECTED_REGIONS for count in season_counts.values()):
        errors.append(f"season sample counts are not 36 each: {season_counts}")

    summary = {
        "stage": "4-P",
        "sourceStage": "4-O",
        "dataset": "ERA5",
        "provider": "Open-Meteo Historical Weather API",
        "timezone": "Asia/Tokyo",
        "expectedBatchCount": 4,
        "observedBatchCount": len(batch_reports),
        "expectedActiveRegionCount": EXPECTED_REGIONS,
        "observedUniqueRegionCount": len(unique_regions),
        "expectedRegionSeasonSampleCount": EXPECTED_REGIONS * 4,
        "observedRegionSeasonSampleCount": len(observed_region_seasons),
        "seasonSampleCounts": season_counts,
        "duplicateRegions": duplicates,
        "missingRegions": missing_regions,
        "unexpectedRegions": unexpected_regions,
        "duplicateRegionSeasonSamples": duplicate_samples,
        "missingRegionSeasonSamples": missing_samples,
        "unexpectedRegionSeasonSamples": unexpected_samples,
        "forecastEngineEnabled": False,
        "productionChanged": False,
        "errors": errors,
        "passed": not errors,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "stage4p-japan-seasonal-integrity.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    if errors:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
