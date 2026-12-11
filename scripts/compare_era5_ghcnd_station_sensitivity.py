#!/usr/bin/env python3
"""Compare selected alternate GHCN stations against the same ERA5 regional archive."""
from __future__ import annotations
import argparse
import json
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts.compare_era5_ghcnd_daily import parse_dly, scores


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--era5-dir", type=Path, required=True)
    p.add_argument("--ghcnd-dir", type=Path, required=True)
    p.add_argument("--quality-file", type=Path, required=True)
    p.add_argument("--station-map", type=Path, required=True)
    p.add_argument("--output", type=Path, required=True)
    a = p.parse_args()
    quality = json.loads(a.quality_file.read_text(encoding="utf-8"))
    overrides = json.loads(a.station_map.read_text(encoding="utf-8"))
    station_rows = {(s["subregionId"], s["stationId"]): s for s in quality.get("stations", [])}
    results = []
    for region_id, station_id in overrides.items():
        row = station_rows.get((region_id, station_id))
        archive_path = a.era5_dir / f"{region_id}.json"
        dly_path = a.ghcnd_dir / f"{station_id}.dly"
        if row is None or not archive_path.exists() or not dly_path.exists():
            results.append({"regionId": region_id, "stationId": station_id, "status": "input-or-audit-record-missing"})
            continue
        archive = json.loads(archive_path.read_text(encoding="utf-8"))
        dates, rain = archive["daily"]["time"], archive["daily"]["precipitationMm"]
        observed = parse_dly(dly_path, station_id)
        pairs = [(observed[d], float(v)) for d, v in zip(dates, rain) if v is not None and d in observed]
        results.append({
            "regionId": region_id, "stationId": station_id,
            "stationName": row.get("stationName"),
            "distanceKm": row.get("distanceKm"),
            "stationQualityTier": row.get("qualityTier"),
            "stationCoveragePct": row.get("elementCoveragePct", {}).get("PRCP"),
            "stationUseFlag": "limited",
            "scores": scores(pairs, 1.0),
            "caveats": ["alternative-station sensitivity only; not a replacement for the baseline",
                        "same ISO date; local observation-day boundary not harmonized",
                        "all audited pilot candidates remain limited; no station is approved"]
        })
    a.output.parent.mkdir(parents=True, exist_ok=True)
    a.output.write_text(json.dumps({"schemaVersion":1,"status":"diagnostic-only",
        "purpose":"station-selection sensitivity analysis","regions":results},
        ensure_ascii=False,indent=2)+"\n",encoding="utf-8")


if __name__ == "__main__":
    main()
