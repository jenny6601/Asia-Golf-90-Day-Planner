# Stage 4-I — Japan-wide ERA5 daily / JMA diagnostic comparison

## Purpose

Prepare a Japan-wide diagnostic comparison between ERA5 single-level reanalysis and independently quality-checked JMA daily station observations. This stage does not change the forecast engine, climate normals, PWA, production UI, or production branch.

Okinawa is included as ordinary Japan coverage within the same 37-subregion workflow. There is no Okinawa-specific engine or validation process.

## Source policy

- ERA5 dataset: Copernicus ERA5 hourly data on single levels (reanalysis-era5-single-levels), not ERA5-Land.
- Do not use ERA5-Land or SEAS5 hindcast.
- Planning grid: 0.25-degree expected coordinates in config/global/era5-grid-points-japan.json. These are request-planning estimates only. Each downloaded file's returned grid coordinates must be checked before acceptance.
- Daily comparison fields only: precipitation total (mm), daily minimum 2 m temperature (°C), daily maximum 2 m temperature (°C).
- No wind or dew point in playability or this diagnostic comparison.

## Daily aggregation contract

The comparator accepts a normalized daily ERA5 JSON document only when it declares:
- sourceId=ERA5_HOURLY_SINGLE_LEVELS
- dataset=reanalysis-era5-single-levels
- timezone=Asia/Tokyo
- dayBoundary=00:00-24:00 Asia/Tokyo
- dailyAggregationValidated=true
- precipitation unit mm; temperature unit degC

The upstream hourly-to-daily aggregation must explicitly document its handling of hourly timestamps, accumulation semantics for total precipitation, the 24-hour JST day window, and missing hours. Do not assume that a UTC calendar day equals a JMA observation day. A daily record with incomplete hourly coverage must not be marked validated. No daily aggregation is claimed complete merely because the comparator exists.

## JMA acceptance

- Source ID must be JMA_DAILY_OBSERVATION and the imported JMA quality policy must be validated.
- For every paired day, precipitation, minimum temperature, and maximum temperature must each have quality code 8 and a valid numeric value.
- Missing, quasi-normal, insufficient, suspicious, or otherwise non-normal records are excluded; never convert missing values to zero.
- Station distance is reported; default maximum distance is 75 km. The threshold is a diagnostic screen, not automatic proof of representativeness.
- Homogeneity and station-history review remain separate approval gates from numerical comparison.

## Outputs and safeguards

scripts/compare_era5_jma_daily.py produces per-region paired-day counts, MAE, ERA5-minus-JMA bias, and 1 mm wet-day contingency counts. Regions without an assigned JMA station remain unavailable.

The report is marked diagnostic-only: climate baseline disabled, forecast enabled false, bias correction disabled.

The script rejects ERA5-Land source IDs, non-JST day boundaries, unvalidated daily aggregation, wrong units, and JMA inputs without validated quality policy.

## Current result

- Japan mapping covers all 37 subregions, including Okinawa within Japan.
- The 0.25-degree grid points are planning estimates and have not been confirmed against actual downloaded ERA5 files.
- No ERA5 daily dataset has been downloaded or accepted by this stage.
- No official JMA daily CSV has been imported; the JMA queue still reports 0 daily-data-verified stations and 0 approved stations.
- Consequently, no empirical ERA5-versus-JMA scores are available yet.

## Next operational input

Acquire ERA5 hourly single-level source data for the 37 regional points, inspect returned grid coordinates and hourly completeness, then produce daily JST records using the aggregation contract above. In parallel, import the Japan-wide JMA ObsDL CSV exports and run the strict station audit. Only then run the comparison.

## Guardrails

- Development branch only: asia-eight-country-shared-engine.
- No production UI changes, deployment, or merge to main.
- No forecast-engine ingestion or bias correction.
- No ERA5-Land, no SEAS5, and no separate Okinawa workflow.
