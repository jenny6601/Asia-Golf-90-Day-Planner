#!/usr/bin/env python3
"""Validate the Okinawa JMA 1991-2020 primary station acquisition manifest."""
import json
from pathlib import Path

MANIFEST = Path("config/okinawa/jma-daily-acquisition-batch-1991-2020.json")
EXPECTED_REGIONS = {
    "JP-OKI-MAIN-NORTH", "JP-OKI-MAIN-CENTRAL", "JP-OKI-MAIN-SOUTH",
    "JP-OKI-OUTER-ISLANDS", "JP-OKI-YAEYAMA"
}
EXPECTED_STATIONS = {"91107", "91166", "91241", "93041", "94101"}
REQUIRED = {"PRCP", "TMAX", "TMIN"}

def validate(data):
    assert data["period"] == {"start":"1991-01-01","end":"2020-12-31","calendarDays":10958}
    assert data["sourceUrl"] == "https://www.data.jma.go.jp/risk/obsdl/"
    stations = data["stations"]
    assert len(stations) == 5
    assert {x["stationId"] for x in stations} == EXPECTED_STATIONS
    assert {x["regionId"] for x in stations} == EXPECTED_REGIONS
    assert len({x["regionId"] for x in stations}) == 5
    for station in stations:
        assert station["primary"] is True
        assert set(station["requiredElements"]) == REQUIRED
        assert station["latitude"] and station["longitude"]
        assert 0 < station["distanceToRepresentativeKm"] <= 25
    assert data["supplementaryRainGauge"]["stationId"] == "93051"
    assert data["supplementaryRainGauge"]["requiredElements"] == ["PRCP"]
    assert data["approvalGate"]["stationApproved"] is False
    assert data["approvalGate"]["weatherIngestionEnabled"] is False
    return {"primaryStations":len(stations),"regions":len(EXPECTED_REGIONS),
            "calendarDays":data["period"]["calendarDays"],"allRequiredElements":True,
            "activation":False}

if __name__ == "__main__":
    data=json.loads(MANIFEST.read_text(encoding="utf-8"))
    print(json.dumps(validate(data),ensure_ascii=False))
