# Stage 4-J — ERA5 hourly to JST daily aggregation

## Scope and safeguards
Development branch only; Japan's 37 subregions, Okinawa included in the same workflow. No download, UI change, main merge, deployment, or forecast/climate/bias-correction activation. ERA5-Land and SEAS5 remain excluded.

## ERA5 time semantics
- 2 m temperature is instantaneous at its validity timestamp.
- ERA5 HRES reanalysis total precipitation is a forecast-only accumulated parameter. Each hourly archived value is the accumulation for the hour ending at the validity time (since the previous post-processing), not a running total from forecast initialization.
- A value timestamped 00 UTC covers the preceding hour.
- Official references:
  https://confluence.ecmwf.int/pages/viewpage.action?pageId=153387754
  https://confluence.ecmwf.int/pages/viewpage.action?pageId=177481858

## JST daily window
For JST date D, require 24 instantaneous temperature samples at D 00:00–23:00 and 24 one-hour precipitation accumulations ending D 01:00 through next-day 00:00. Convert timestamps with Asia/Tokyo, precipitation metres to mm, temperature Kelvin to °C. Every day requires all 48 required field samples. Missing values/hours, duplicate timestamps, invalid ranges, or unexpected returned grid coordinates reject the day/region. Missing rain is never zero-filled.

## Input contract
Required sourceId ERA5_HOURLY_SINGLE_LEVELS, dataset reanalysis-era5-single-levels, timezone Asia/Tokyo, dayBoundary 00:00-24:00 Asia/Tokyo, precipitation unit m, temperature unit K, and explicit temporal semantics identifiers. Each region includes subregionId, returnedGridPoint, and hourlyRecords with validTimeUtc, totalPrecipitationM, temperature2mK. The input adapter must preserve hourly forecast accumulation intervals, not substitute analysis values or cumulative forecast totals.

## Implementation
- Script: scripts/aggregate_era5_hourly_jst.py
- Tests: tests/test_aggregate_era5_hourly_jst.py
- Output matches the daily comparator's source/timezone/day-boundary contract.
- Output includes accepted/rejected counts and keeps climate baseline, forecast and bias correction disabled.
- Tests use synthetic data only; they are not empirical weather validation.

## Current status
Aggregation logic and synthetic tests are implemented. Actual ERA5 hourly files and official JMA CSVs have not been imported. Returned grid coordinates, real-data completeness and ERA5-vs-JMA scores remain unverified.
