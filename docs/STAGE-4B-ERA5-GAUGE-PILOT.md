# Stage 4-B — ERA5 × GHCN-Daily pilot

## Purpose
Run an offline, diagnostic comparison of ERA5 daily precipitation against NOAA GHCN-Daily station observations for six existing subregions in the eight-country project.

## Pilot regions
- Japan: `JP-OKI-MAIN-CENTRAL`
- Korea: `KR-CAP-01`, `KR-JJ-01`
- Thailand: `TH-BKK-01`
- Singapore: `SG-ISLAND-01`
- Indonesia: `ID-BALI-01`

## Automated data flow
The development-only GitHub Actions workflow downloads the candidate NOAA NCEI GHCN-Daily `.dly` files to the ephemeral runner, pairs unflagged PRCP observations with the existing ERA5 archive by ISO date, and publishes diagnostic JSON reports as a 30-day workflow artifact. Station data are not committed to the repository.

## Metrics
- Wet-day threshold: 1.0 mm/day.
- POD, FAR, CSI for wet-day detection.
- Mean bias, MAE and RMSE for daily rainfall amount.
- GHCN quality-flagged and missing PRCP records are excluded.

## Guardrails
All current pilot station candidates are marked `limited` in the station-quality audit. Outputs are diagnostic-only and must not be used to approve stations, train or correct the forecast engine, or alter regional forecast values. Same-ISO-date matching does not harmonize station-local and ERA5 daily boundaries. Review station representativeness and coverage before interpreting regional performance. No UI changes, production deployment, or merge to `main`.
