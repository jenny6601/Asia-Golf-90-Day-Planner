#!/usr/bin/env python3
"""Download baseline and alternative NOAA GHCN-Daily station files for Stage 4-B."""
from __future__ import annotations
import argparse
import json
import time
import urllib.error
import urllib.request
from pathlib import Path


def download_station(station_id: str, output_dir: Path, retries: int = 3) -> dict:
    output_dir.mkdir(parents=True, exist_ok=True)
    destination = output_dir / f"{station_id}.dly"
    url = f"https://www.ncei.noaa.gov/pub/data/ghcn/daily/all/{station_id}.dly"
    request = urllib.request.Request(url, headers={"User-Agent": "AsiaGolfClimate-ERA5-GHCN-validation/1.0"})
    last_error = None
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                data = response.read()
            if not data:
                raise ValueError("empty response")
            destination.write_bytes(data)
            return {"stationId": station_id, "status": "downloaded", "bytes": len(data), "url": url}
        except (urllib.error.URLError, TimeoutError, ValueError) as exc:
            last_error = str(exc)
            if attempt + 1 < retries:
                time.sleep(2 ** attempt)
    return {"stationId": station_id, "status": "failed", "error": last_error, "url": url}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--quality-file", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--regions", nargs="+", required=True)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--station-map", type=Path)
    args = parser.parse_args()
    quality = json.loads(args.quality_file.read_text(encoding="utf-8"))
    region_map = {row["subregionId"]: row for row in quality.get("regions", [])}
    station_ids = {
        region_map[r]["bestCandidate"]["stationId"]
        for r in args.regions if r in region_map and region_map[r].get("bestCandidate")
    }
    if args.station_map:
        overrides = json.loads(args.station_map.read_text(encoding="utf-8"))
        station_ids.update(overrides[r] for r in args.regions if r in overrides)
    results = [download_station(station, args.output_dir) for station in sorted(station_ids)]
    args.manifest.parent.mkdir(parents=True, exist_ok=True)
    args.manifest.write_text(json.dumps({
        "schemaVersion": 1, "source": "NOAA NCEI GHCN-Daily",
        "periodRequested": "1991-2020", "results": results
    }, indent=2) + "\n", encoding="utf-8")
    failed = [item for item in results if item["status"] != "downloaded"]
    if failed:
        raise SystemExit(f"{len(failed)} GHCN station download(s) failed; see manifest")


if __name__ == "__main__":
    main()
