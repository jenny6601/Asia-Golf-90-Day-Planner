# 80-Region D17-D90 Batch Outlook

## Purpose
Apply the existing regional D17-D90 outlook contract to the eight-country, 80-subregion registry. This is a data-processing layer only; it does not alter the App UI or production branch.

## Input contract
Each region supplies:
- `countryCode` and unique `subregionId`
- local `today` in YYYY-MM-DD
- validated Open-Meteo seasonal payload (`weekly` EC46 and `monthly` SEAS5)
- `historicalDays` expanded from the ERA5 1991-2020 same-calendar-day normals for the region and target dates

The batch processor does not fetch network data, fill missing historical values, interpolate missing seasonal periods, or turn weekly/monthly aggregates into daily deterministic forecasts.

## Registry gate
Exactly 80 unique regions are required, with country distribution JP 37, KR 6, CN 7, VN 6, TH 7, MY 8, SG 1, ID 8. A registry mismatch fails the batch before results are returned.

## Per-region handling
- `complete`: D17-D45 and D46-D90 represented-day coverage is complete.
- `partial`: region is retained, with missing periods/days reported.
- `error`: region-specific invalid input is retained as an error; other regions continue.

## Aggregate coverage
Reports region-days separately for D17-D45 (80 x 29 = 2,320) and D46-D90 (80 x 45 = 3,600). Coverage is data representation only, not forecast accuracy or skill.

## Scope safeguards
No UI, CSS, interaction, D01-D16 forecast, production branch, deployment, observation validation, or source-weight changes.
