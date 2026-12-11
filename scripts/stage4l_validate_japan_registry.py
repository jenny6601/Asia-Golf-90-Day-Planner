#!/usr/bin/env python3
"""Stage 4-L: validate Japan's active ERA5 region registry without downloading data."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GRID = ROOT / "config/global/era5-grid-points-japan.json"
SUBREGIONS = ROOT / "config/global/weather-subregions.json"
CLUSTERS = ROOT / "config/global/japan-golf-clusters.json"
EXPECTED_EXCLUDED = {"JP-OKI-YAEYAMA"}

def load(path):
    with path.open(encoding="utf-8") as f:
        return json.load(f)

grid = load(GRID)
all_subregions = load(SUBREGIONS)
clusters = load(CLUSTERS)
jp = next(c for c in all_subregions["countries"] if c["countryCode"] == "JP")
subregions = jp["subregions"]
points = grid["points"]
cluster_rows = clusters["clusters"]

sub_ids = [x["id"] for x in subregions]
point_ids = [x["subregionId"] for x in points]
excluded = {x["subregionId"] for x in points if x.get("forecastExcluded") is True}
active_points = [x for x in points if not x.get("forecastExcluded", False)]
active_ids = {x["subregionId"] for x in active_points}
cluster_ids = {x["id"] for x in cluster_rows}
sub_cluster_ids = {x.get("golfClusterId") for x in subregions if x["id"] not in EXPECTED_EXCLUDED}

errors = []
def check(condition, message):
    if not condition:
        errors.append(message)

check(len(sub_ids) == 37 and len(set(sub_ids)) == 37, "Japan registry must contain 37 unique subregion IDs")
check(len(point_ids) == 37 and len(set(point_ids)) == 37, "ERA5 grid registry must contain 37 unique point IDs")
check(excluded == EXPECTED_EXCLUDED, f"Excluded IDs must be exactly {sorted(EXPECTED_EXCLUDED)}; got {sorted(excluded)}")
check(len(active_points) == 36, f"Expected 36 active ERA5 points; got {len(active_points)}")
check(active_ids == set(sub_ids) - EXPECTED_EXCLUDED, "Active ERA5 point IDs do not match Japan subregions minus explicit exclusion")
check(cluster_ids == active_ids, "Active golf-cluster IDs must match active ERA5 point IDs exactly")
check(len(cluster_rows) == 36 and clusters.get("count") == 36, "Cluster registry count must be 36")
check(sub_cluster_ids == active_ids, "Japan subregion golfClusterId values do not match active cluster IDs")
check(grid.get("activeSubregionCount") == 36, "Grid metadata activeSubregionCount must be 36")
check(set(grid.get("excludedSubregionIds", [])) == EXPECTED_EXCLUDED, "Grid exclusion metadata is inconsistent")

for p in active_points:
    lat = p.get("expectedEra5GridPoint", {}).get("latitude")
    lon = p.get("expectedEra5GridPoint", {}).get("longitude")
    check(isinstance(lat, (int, float)) and isinstance(lon, (int, float)), f"{p['subregionId']}: missing numeric expected grid coordinates")
    if isinstance(lat, (int, float)) and isinstance(lon, (int, float)):
        check(abs(lat * 4 - round(lat * 4)) < 1e-8, f"{p['subregionId']}: latitude is not on 0.25-degree grid")
        check(abs(lon * 4 - round(lon * 4)) < 1e-8, f"{p['subregionId']}: longitude is not on 0.25-degree grid")
    check(p.get("timezone") == "Asia/Tokyo", f"{p['subregionId']}: timezone must be Asia/Tokyo")

if errors:
    print("STAGE_4L_REGISTRY_QA=FAIL")
    for e in errors:
        print(f"- {e}")
    raise SystemExit(1)

print("STAGE_4L_REGISTRY_QA=PASS")
print(f"registered_subregions={len(sub_ids)}")
print(f"active_era5_regions={len(active_points)}")
print(f"active_golf_clusters={len(cluster_rows)}")
print(f"explicitly_excluded={','.join(sorted(excluded))}")
print("forecast_engine_activated=false")
