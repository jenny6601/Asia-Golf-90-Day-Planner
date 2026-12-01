# Stage 7 Batch 2.10 — 80-region D17-D90 integration acceptance

## Scope
This stage validates the integrated path from the already stored regional ERA5 daily climatology through the strict Open-Meteo seasonal evidence normalizer and the canonical daily forecast orchestrator. It is a test-only acceptance stage. No live provider forecast is represented by the synthetic seasonal contract fixtures.

## Integration path
1. Load the canonical 80-region registry and stored ERA5 1991-2020 365-day normals.
2. Convert each requested local date to the exact regional daily climatology using `normalizeStoredEra5RegionDailyNormals`.
3. Normalize a weekly EC46 contract fixture with explicit validFrom/validTo and Celsius unit metadata.
4. Normalize monthly SEAS5 operational-forecast contract fixtures with explicit month keys and Celsius unit metadata.
5. Feed normalized evidence to `buildForecastPlan`.
6. Assert the 29-day D17-D45 weekly band and 45-day D46-D90 monthly band independently.

## Expected coverage
- 80 registered subregions × 74 long-range days = 5,920 daily estimate records.
- D17-D45: 80 × 29 = 2,320 weekly-band records.
- D46-D90: 80 × 45 = 3,600 monthly-band records.
- Five Okinawa subregions are separately tested.
- D01-D16 remains unavailable in this integration fixture because no short-range operational forecast is supplied. This is intentional and prevents test fixtures from masquerading as live forecast data.

## Safety and evidence assertions
- D17-D45 can consume only the weekly EC46 signal.
- D46-D90 can consume only the monthly SEAS5 signal.
- The two model families remain visible in source evidence metadata.
- Temperature central estimates are calculated from exact-date daily climatology plus the relevant horizon anomaly.
- Confidence remains low for D17-D45 and very low for D46-D90.
- Daily rainfall amount, date-specific rain probability and weather code remain null.
- Wet-day frequency remains a climatological frequency and is not converted to daily rain probability.
- All long-range rows remain ineligible for recommendation ranking until independent backtesting and calibration are completed.
- The top-level plan remains partial because D01-D16 operational forecast data is intentionally absent from this fixture.

## Fixture disclosure
Seasonal input values are deterministic test fixtures, not live EC46 or SEAS5 forecasts. The test proves schema mapping, period routing, daily normal alignment, provenance preservation and null-safety. It does not establish operational forecast accuracy or source availability. The Open-Meteo weekly response still requires an explicit weekly validTo before its records can enter this strict pipeline.

## Scope exclusions
No production UI connection, production activation, ranking, main-branch update, production deployment, station data, ERA5-Land or SEAS5 hindcast. The monthly SEAS5 label refers to the operational seasonal forecast model family in the API response, not a hindcast dataset.
