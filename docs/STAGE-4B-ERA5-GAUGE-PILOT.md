# Stage 4-B — ERA5 × GHCN-Daily pilot

## Purpose
Run an offline, diagnostic comparison of ERA5 daily precipitation against NOAA GHCN-Daily station observations for a small set of the eight-country project's existing subregions.

## Inputs
- ERA5 archive JSON files from `public/data/long-range/analog-daily-history/`.
- NOAA GHCN-Daily `.dly` files, one per station, supplied locally under a directory.
- `data/observation-stations/ghcnd-daily-record-quality-1991-2020.json`.

## Pilot selection
Use existing project IDs only. Initial pilot: `JP-OKI-MAIN-CENTRAL`, `KR-CAP-01`, `KR-JJ-01`, `TH-BKK-01`, `SG-ISLAND-01`, and `ID-BALI-01`.

These are diagnostic candidates, not approved station-region pairs. The current quality audit marks the listed candidates as limited; therefore results must be interpreted cautiously. Distance and completeness warnings are retained in output.

## Metrics
- Wet-day threshold: 1.0 mm/day.
- POD, FAR, CSI for wet-day detection.
- Mean bias, MAE and RMSE for daily rainfall amount.
- Pair only valid, unflagged GHCN PRCP records on matching ISO dates.

## Run
```bash
python scripts/compare_era5_ghcnd_daily.py \
  --era5-dir public/data/long-range/analog-daily-history \
  --ghcnd-dir /path/to/ghcnd-dly \
  --quality-file data/observation-stations/ghcnd-daily-record-quality-1991-2020.json \
  --output reports/stage-4b-era5-ghcnd-pilot.json \
  --regions JP-OKI-MAIN-CENTRAL KR-CAP-01 KR-JJ-01 TH-BKK-01 SG-ISLAND-01 ID-BALI-01
```

## Guardrails
This script does not download station data, approve stations, modify ERA5 archives, alter the forecast engine, or perform bias correction. A station marked limited remains diagnostic-only. Same-date pairing does not resolve local-day boundary differences. Regional representativeness must be reviewed before drawing conclusions. No UI or production deployment is included.
