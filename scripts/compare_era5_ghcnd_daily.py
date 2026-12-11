#!/usr/bin/env python3
"""Diagnostic ERA5-vs-GHCN-Daily precipitation comparison for selected regions.

This is an offline comparator: GHCN .dly files must be supplied locally.
It never approves stations, changes forecast data, or applies bias correction.
"""
from __future__ import annotations
import argparse
import json
import math
from pathlib import Path
from collections import defaultdict


def parse_dly(path: Path, station_id: str) -> dict[str, float]:
    """Parse GHCN-Daily fixed-width DLY records; retain unflagged PRCP only."""
    values: dict[str, float] = {}
    for line in path.read_text(encoding="ascii", errors="replace").splitlines():
        if len(line) < 21 or line[0:11] != station_id or line[17:21] != "PRCP":
            continue
        year, month = int(line[11:15]), int(line[15:17])
        payload = line[21:]
        for day in range(1, min(31, len(payload) // 8) + 1):
            cell = payload[(day - 1) * 8: day * 8]
            if len(cell) != 8:
                continue
            raw = int(cell[:5])
            mflag, qflag = cell[5], cell[6]
            if raw == -9999 or qflag.strip():
                continue
            # M-flag is retained as a provenance caveat; Q-flagged values are excluded.
            # GHCN PRCP units are tenths of millimetres.
            values[f"{year:04d}-{month:02d}-{day:02d}"] = max(0.0, raw / 10.0)
    return values


def scores(pairs: list[tuple[float, float]], wet_threshold: float = 1.0) -> dict:
    if not pairs:
        return {"pairedDays": 0, "status": "no-overlap"}
    obs = [p[0] for p in pairs]
    era = [p[1] for p in pairs]
    hits = sum(o >= wet_threshold and e >= wet_threshold for o, e in pairs)
    misses = sum(o >= wet_threshold and e < wet_threshold for o, e in pairs)
    false_alarms = sum(o < wet_threshold and e >= wet_threshold for o, e in pairs)
    errors = [e - o for o, e in pairs]
    denom = hits + misses + false_alarms
    return {
        "pairedDays": len(pairs),
        "wetThresholdMm": wet_threshold,
        "observedWetDays": sum(x >= wet_threshold for x in obs),
        "era5WetDays": sum(x >= wet_threshold for x in era),
        "POD": hits / (hits + misses) if hits + misses else None,
        "FAR": false_alarms / (hits + false_alarms) if hits + false_alarms else None,
        "CSI": hits / denom if denom else None,
        "meanBiasMm": sum(errors) / len(errors),
        "MAE_mm": sum(abs(x) for x in errors) / len(errors),
        "RMSE_mm": math.sqrt(sum(x*x for x in errors) / len(errors)),
        "status": "diagnostic-only",
    }


def run(era5_dir: Path, ghcnd_dir: Path, quality_file: Path, output: Path,
        region_ids: list[str], max_distance_km: float, wet_threshold: float) -> dict:
    quality = json.loads(quality_file.read_text(encoding="utf-8"))
    region_map = {r["subregionId"]: r for r in quality.get("regions", [])}
    reports = []
    for region_id in region_ids:
        region = region_map.get(region_id)
        if not region or not region.get("bestCandidate"):
            reports.append({"regionId": region_id, "status": "no-station-candidate"})
            continue
        candidate = region["bestCandidate"]
        station_id = candidate["stationId"]
        archive_path = era5_dir / f"{region_id}.json"
        dly_path = ghcnd_dir / f"{station_id}.dly"
        if not archive_path.exists() or not dly_path.exists():
            reports.append({"regionId": region_id, "stationId": station_id,
                            "status": "input-missing",
                            "missing": [str(p) for p in (archive_path, dly_path) if not p.exists()]})
            continue
        archive = json.loads(archive_path.read_text(encoding="utf-8"))
        dates = archive["daily"]["time"]
        rain = archive["daily"]["precipitationMm"]
        if len(dates) != len(rain):
            raise ValueError(f"{region_id}: ERA5 date/rain array lengths differ")
        observed = parse_dly(dly_path, station_id)
        pairs = [(observed[d], float(v)) for d, v in zip(dates, rain)
                 if v is not None and d in observed]
        distance = float(candidate.get("distanceKm", 99999))
        tier = candidate.get("qualityTier", "unknown")
        reports.append({
            "regionId": region_id, "stationId": station_id,
            "stationName": candidate.get("stationName"),
            "distanceKm": distance, "stationQualityTier": tier,
            "stationCoveragePct": candidate.get("elementCoveragePct", {}).get("PRCP"),
            "stationUseFlag": "limited" if distance > max_distance_km or tier not in ("robust", "acceptable") else "candidate-only",
            "scores": scores(pairs, wet_threshold),
            "caveats": ["same ISO calendar date; local-day boundary not harmonized",
                        "single station may not represent the regional golf-course cluster",
                        "GHCN station quality tier is a data-completeness screen, not station approval"],
        })
    result = {"schemaVersion": 1, "status": "diagnostic-only",
              "source": "ERA5 daily archive paired with supplied NOAA GHCN-Daily PRCP .dly",
              "period": "1991-2020", "regions": reports}
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return result


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--era5-dir", type=Path, required=True)
    p.add_argument("--ghcnd-dir", type=Path, required=True)
    p.add_argument("--quality-file", type=Path, required=True)
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--regions", nargs="+", required=True)
    p.add_argument("--max-distance-km", type=float, default=75.0)
    p.add_argument("--wet-threshold-mm", type=float, default=1.0)
    a = p.parse_args()
    run(a.era5_dir, a.ghcnd_dir, a.quality_file, a.output, a.regions,
        a.max_distance_km, a.wet_threshold_mm)


if __name__ == "__main__":
    main()
