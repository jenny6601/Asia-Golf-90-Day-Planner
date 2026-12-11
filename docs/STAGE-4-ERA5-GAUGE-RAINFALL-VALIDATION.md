# Stage 4 — ERA5 vs Independent Gauge Rainfall Validation

## Scope
Validate the existing 79-region ERA5 daily analog archive against independent daily rain-gauge records. Keep the eight-country scope unchanged. This stage is diagnostic only: it does not change the forecast engine, apply bias correction, approve station mappings, or enable observation ingestion.

## Inputs
- ERA5: `public/data/long-range/analog-daily-history/{regionId}.json`, model ERA5 reanalysis, 1991-01-01 through 2020-12-31.
- Independent gauges: NOAA GHCN-Daily `.dly` station files.
- Station shortlist and element-wise completeness: `data/observation-stations/ghcnd-daily-record-quality-1991-2020.json`.

The existing GHCN quality audit found 238 candidate station/region rows across 80 represented region IDs; 11 rows are classified acceptable, 225 limited and 2 unusable. No station is approved. The shortlist is a screening source, not proof of spatial representativeness.

## Pairing and quality rules
- Pair only matching ISO dates and valid, unflagged PRCP values.
- Convert GHCN tenths of millimetres to millimetres; preserve trace precipitation as 0 mm for the 1 mm wet-day threshold.
- Missing values and nonblank quality flags are excluded, never converted to zero.
- Report station distance and 30-year completeness tier. Do not silently accept distant stations.
- Report wet-day contingency at 1 mm (POD, FAR, CSI, frequency bias), plus precipitation MAE, RMSE and ERA5-minus-gauge bias.
- Report monthly diagnostics so monsoon/seasonal weaknesses are visible.
- Local observation-day conventions can differ by station; date pairing is a first-pass diagnostic and any suspected day-boundary mismatch must be reviewed before interpreting bias.

## Run
```bash
python scripts/compare_era5_ghcnd_daily.py
```
Optional bounded pilot:
```bash
python scripts/compare_era5_ghcnd_daily.py --regions JP-OKI-MAIN-CENTRAL KR-CAP-01 --minimum-pairs 365
```

Output: `data/observation-stations/era5-ghcnd-rainfall-validation-1991-2020.json`.

## Interpretation gates
- Do not rank a region from fewer than 365 paired valid days.
- Treat station quality below acceptable or distance above 75 km as comparison-limited.
- Separate station representativeness, observation-day convention and ERA5 grid-cell error; do not attribute all differences to ERA5.
- No bias correction until independent official-network cross-checks and regional/seasonal repeatability are established.
