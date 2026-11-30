#!/usr/bin/env python3
"""Validate the public 80-region forecast document against the app catalog."""
import json
import sys
from pathlib import Path

def main(data_path, catalog_path):
    data = json.loads(Path(data_path).read_text(encoding="utf-8"))
    catalog = json.loads(Path(catalog_path).read_text(encoding="utf-8"))
    catalog_ids = {r["id"] for c in catalog["countries"] for r in c["subregions"]}
    assert len(catalog_ids) == 80, f"catalog has {len(catalog_ids)} unique regions"
    assert data["region_count"] == 80
    assert set(data["regions"]) == catalog_ids, "published region IDs differ from app catalog"
    assert data["provider_order"] == ["visual_crossing", "foreca", "open_meteo"]
    for region_id, region in data["regions"].items():
        providers = region["providers"]
        assert set(providers) == set(data["provider_order"]), region_id
        for key in ("visual_crossing", "open_meteo"):
            source = providers[key]
            assert source["temporal_resolution"] == "hourly"
            for row in source["hourly"]:
                assert row["time_local"][11:13].isdigit()
                hour = int(row["time_local"][11:13])
                assert 9 <= hour < 15, (region_id, key, row["time_local"])
        foreca = providers["foreca"]
        assert foreca["temporal_resolution"] == "3-hourly"
        for row in foreca["three_hourly"]:
            assert row["interval_hours"] == 3
            assert row["time_local"], (region_id, row)
        # A public document must never expose provider credentials or request URLs.
        serialized = json.dumps(region, ensure_ascii=False).lower()
        for forbidden in ("api_key", "authorization", "resolved_address", "request_url", "token="):
            assert forbidden not in serialized, (region_id, forbidden)
    print(json.dumps({"regions":80,"providers":3,"catalog_id_match":True,"daytime_window":"09:00-15:00","status":"passed"}))

if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("usage: test_published_forecast_contract.py DATA_JSON CATALOG_JSON")
    main(sys.argv[1], sys.argv[2])
