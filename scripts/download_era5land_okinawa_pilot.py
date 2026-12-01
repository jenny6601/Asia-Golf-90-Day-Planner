#!/usr/bin/env python3
"""Download the four approved Okinawa ERA5-Land pilot regions.

Requires CDSAPI_URL and CDSAPI_KEY environment variables. Saves raw request
archives and a resumable audit JSON; never commits downloaded binary data.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "data/era5-land-eight-country-1991-2020/production-request-manifest.json"
PILOT_REGIONS = [
    "JP-OKI-MAIN-NORTH",
    "JP-OKI-MAIN-CENTRAL",
    "JP-OKI-MAIN-SOUTH",
    "JP-OKI-OUTER-ISLANDS",
]


def valid_zip(path: Path) -> bool:
    if not path.is_file() or path.stat().st_size < 1024:
        return False
    try:
        with zipfile.ZipFile(path) as archive:
            return archive.testzip() is None and bool(archive.namelist())
    except (zipfile.BadZipFile, OSError):
        return False


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", default="artifacts/era5land-okinawa-pilot")
    parser.add_argument("--regions", nargs="*", default=PILOT_REGIONS)
    args = parser.parse_args()

    if not os.environ.get("CDSAPI_KEY"):
        parser.error("CDSAPI_KEY environment variable is required; add it as a GitHub Actions secret.")
    if not os.environ.get("CDSAPI_URL"):
        os.environ["CDSAPI_URL"] = "https://cds.climate.copernicus.eu/api"

    unknown = set(args.regions) - set(PILOT_REGIONS)
    if unknown:
        parser.error(f"Pilot is restricted to the four approved Okinawa regions: {sorted(unknown)}")

    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    if manifest.get("dataset") != "reanalysis-era5-land":
        raise SystemExit("Unexpected dataset in request manifest.")
    if "JP-OKI-YAEYAMA" in manifest.get("excludedSubregionIds", []):
        pass
    elif any(row.get("subregionId") == "JP-OKI-YAEYAMA" for row in manifest.get("requests", [])):
        raise SystemExit("Excluded Yaeyama/Kohama region unexpectedly appears in request manifest.")

    selected = [row for row in manifest["requests"] if row["subregionId"] in args.regions]
    expected_ids = {f"{region}-{segment}" for region in args.regions for segment in (
        "core-reference-period", "utc-boundary-before", "utc-boundary-after"
    )}
    if {row["requestId"] for row in selected} != expected_ids:
        raise SystemExit(f"Pilot request coverage mismatch: expected {len(expected_ids)}, found {len(selected)}.")
    if any(row.get("status") != "prepared-not-submitted" for row in selected):
        raise SystemExit("Pilot manifest contains an unexpected request state.")

    from cdsapi import Client

    output = ROOT / args.output_dir
    output.mkdir(parents=True, exist_ok=True)
    audit_path = output / "download-audit.json"
    audit = {
        "dataset": manifest["dataset"],
        "referencePeriod": manifest["referencePeriod"],
        "regions": args.regions,
        "variables": manifest["variables"],
        "status": "download-in-progress",
        "requests": [],
        "note": "Raw ERA5-Land files are not climate normals until grid, time, units and accumulation QA passes.",
    }
    client = Client(url=os.environ["CDSAPI_URL"], key=os.environ["CDSAPI_KEY"], quiet=False)

    for index, row in enumerate(selected, start=1):
        target = output / f'{row["requestId"]}.zip'
        record = {
            "requestId": row["requestId"],
            "subregionId": row["subregionId"],
            "segment": row["segment"],
            "expectedGridPoint": row["expectedGridPoint"],
            "status": "pending",
        }
        if valid_zip(target):
            record.update({"status": "downloaded-existing-valid-zip", "bytes": target.stat().st_size})
        else:
            target.unlink(missing_ok=True)
            try:
                print(f"[{index}/{len(selected)}] Submitting {row['requestId']}", flush=True)
                client.retrieve(manifest["dataset"], row["request"], str(target))
                if not valid_zip(target):
                    raise RuntimeError("CDS returned a file that is not a valid, non-empty ZIP archive.")
                record.update({"status": "downloaded", "bytes": target.stat().st_size})
            except Exception as exc:
                record.update({"status": "failed", "error": str(exc)[:2000]})
                audit["requests"].append(record)
                audit["status"] = "partial-failure"
                audit_path.write_text(json.dumps(audit, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                raise
        audit["requests"].append(record)
        audit_path.write_text(json.dumps(audit, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(record, ensure_ascii=False), flush=True)

    audit["status"] = "pilot-downloads-complete-awaiting-data-QA"
    audit_path.write_text(json.dumps(audit, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "status": audit["status"],
        "regions": len(args.regions),
        "requests": len(audit["requests"]),
        "validArchives": sum(x["status"].startswith("downloaded") for x in audit["requests"]),
        "output": str(output.relative_to(ROOT)),
    }, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
