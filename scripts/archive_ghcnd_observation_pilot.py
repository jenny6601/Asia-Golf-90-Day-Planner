#!/usr/bin/env python3
"""Archive a diagnostic NOAA GHCN-Daily observation pilot for eight representative regions.

Station candidates are not approved stations. Preserve all flags and missing values.
This archive is an observation-ingestion pilot only; it does not score forecasts or
feed observations into the production forecast engine.
"""
from __future__ import annotations

import argparse
import json
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ELEMENTS = {"PRCP": 0.1, "TMAX": 0.1, "TMIN": 0.1}
BASE_URL = "https://www.ncei.noaa.gov/pub/data/ghcn/daily/all"


def parse_dly(text: str, station_id: str, start_date: date, end_date: date) -> dict:
    observations: dict[str, dict] = {}
    for line in text.splitlines():
        if len(line) < 21 or line[:11] != station_id:
            continue
        try:
            year, month = int(line[11:15]), int(line[15:17])
        except ValueError:
            continue
        element = line[17:21]
        if element not in ELEMENTS:
            continue
        payload = line[21:]
        for offset in range(min(31, len(payload) // 8)):
            cell = payload[offset * 8:(offset + 1) * 8]
            if len(cell) != 8:
                continue
            try:
                raw = int(cell[:5])
                day = date(year, month, offset + 1)
            except ValueError:
                continue
            if day < start_date or day > end_date:
                continue
            mflag, qflag, sflag = cell[5], cell[6], cell[7]
            valid = raw != -9999 and not qflag.strip()
            row = observations.setdefault(day.isoformat(), {})
            row[element] = {
                "value": round(raw * ELEMENTS[element], 2) if valid else None,
                "rawValue": raw if raw != -9999 else None,
                "unit": "mm" if element == "PRCP" else "degC",
                "mflag": mflag or None,
                "qflag": qflag or None,
                "sflag": sflag or None,
                "valid": valid,
            }
    return dict(sorted(observations.items()))


def download_station(station_id: str, retries: int = 3) -> tuple[str | None, str | None]:
    url = f"{BASE_URL}/{station_id}.dly"
    request = urllib.request.Request(
        url, headers={"User-Agent": "AsiaGolfClimate-observation-pilot/1.0"}
    )
    last_error = None
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                data = response.read()
            if not data:
                raise ValueError("empty response")
            return data.decode("ascii", errors="replace"), None
        except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
            last_error = str(exc)
            if attempt + 1 < retries:
                time.sleep(2 ** attempt)
    return None, last_error


def build_archive(probe: dict, quality: dict, start_date: date, end_date: date,
                  downloader=download_station) -> dict:
    quality_by_region = {
        row["subregionId"]: row for row in quality.get("regions", [])
    }
    results = []
    for item in probe.get("results", []):
        region_id = item.get("subregionId")
        quality_region = quality_by_region.get(region_id)
        candidate = (quality_region or {}).get("bestCandidate") or {}
        station_id = candidate.get("stationId")
        result = {
            "countryCode": item.get("countryCode"),
            "subregionId": region_id,
            "representativeCourseId": item.get("representativeCourseId"),
            "station": {
                "stationId": station_id,
                "name": candidate.get("stationName"),
                "distanceKm": candidate.get("distanceKm"),
                "qualityTier": candidate.get("qualityTier", "unknown"),
                "elementCoveragePct": candidate.get("elementCoveragePct", {}),
                "approvalStatus": "not-approved-diagnostic-only",
            },
            "source": "NOAA NCEI GHCN-Daily",
            "sourceUrl": f"{BASE_URL}/{station_id}.dly" if station_id else None,
            "status": "no-station-candidate",
            "dateRange": {"start": start_date.isoformat(), "end": end_date.isoformat()},
            "observations": {},
            "validDayCounts": {element: 0 for element in ELEMENTS},
            "errors": [],
        }
        if not station_id:
            result["errors"].append("No GHCN-Daily candidate in the current quality audit")
            results.append(result)
            continue
        raw_text, error = downloader(station_id)
        if error:
            result["status"] = "download-failed"
            result["errors"].append(error)
            results.append(result)
            continue
        observations = parse_dly(raw_text or "", station_id, start_date, end_date)
        result["observations"] = observations
        for row in observations.values():
            for element, value in row.items():
                if value.get("valid"):
                    result["validDayCounts"][element] += 1
        result["status"] = "downloaded-with-recent-observations" if observations else "downloaded-no-recent-observations"
        results.append(result)

    return {
        "schemaVersion": 1,
        "archiveType": "eight-country-ghcnd-observation-pilot",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "period": {"start": start_date.isoformat(), "end": end_date.isoformat()},
        "scope": {
            "countryCount": len(results),
            "stationApproval": "none; diagnostic candidates only",
            "regions": [row.get("subregionId") for row in results],
        },
        "summary": {
            "regions": len(results),
            "downloaded": sum(row["status"].startswith("downloaded") for row in results),
            "withRecentObservations": sum(row["status"] == "downloaded-with-recent-observations" for row in results),
            "failed": sum(row["status"] == "download-failed" for row in results),
            "validDaysByElement": {
                element: sum(row["validDayCounts"][element] for row in results)
                for element in ELEMENTS
            },
        },
        "interpretation": (
            "Independent station observations are archived for later forecast pairing. "
            "Station quality tiers, distances, missing values and GHCN flags are retained. "
            "No station is approved; no forecast accuracy is claimed; no production forecast is changed."
        ),
        "results": results,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--probe", type=Path, required=True)
    parser.add_argument("--quality-file", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--lookback-days", type=int, default=120)
    args = parser.parse_args()
    end_date = datetime.now(timezone.utc).date()
    start_date = end_date - timedelta(days=args.lookback_days - 1)
    probe = json.loads(args.probe.read_text(encoding="utf-8"))
    quality = json.loads(args.quality_file.read_text(encoding="utf-8"))
    report = build_archive(probe, quality, start_date, end_date)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    serialized = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    (args.output_dir / "observation-latest.json").write_text(serialized, encoding="utf-8")
    (args.output_dir / f"observation-{end_date.isoformat()}.json").write_text(serialized, encoding="utf-8")
    print(json.dumps(report["summary"], ensure_ascii=False))
    for row in report["results"]:
        print(json.dumps({
            "countryCode": row["countryCode"],
            "subregionId": row["subregionId"],
            "stationId": row["station"]["stationId"],
            "qualityTier": row["station"]["qualityTier"],
            "distanceKm": row["station"]["distanceKm"],
            "status": row["status"],
            "validDayCounts": row["validDayCounts"],
        }, ensure_ascii=False))
    if report["summary"]["failed"] == report["summary"]["regions"]:
        raise SystemExit("All eight GHCN observation downloads failed")


if __name__ == "__main__":
    main()
