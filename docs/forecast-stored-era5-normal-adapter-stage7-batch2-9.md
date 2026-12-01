# Stage 7 Batch 2.9 — Stored ERA5 daily normal adapter

## Purpose
Connect the audited, already-stored ERA5 1991-2020 regional daily climatology to the canonical D17-D90 estimator input contract. This is a pure in-memory adapter; it performs no data download or network request.

## Input requirements
- Dataset provider: Open-Meteo Historical Weather API
- Model: ERA5 reanalysis (explicitly not ERA5-Land)
- Reference period: 1991-2020
- Region: exact registered subregion ID, status complete, 365 daily rows
- Each row must have its expected dayOfYear, finite highMean/lowMean/rainFrequency, rainFrequency in 0..100, and positive integer sample-year counts.

## Mapping
- highMean → highMeanC (°C)
- lowMean → lowMeanC (°C)
- rainFrequency → wetDayFrequencyPct (%)
- sampleYears → minimum of rainSampleYears and temperatureSampleYears
- highStdC and lowStdC remain null because the stored source does not contain these statistics.
- Precipitation amount, percentiles and daily rain probability are not created by this adapter.
- Source provider, model, reference period, generated timestamp and region ID are preserved in provenance.

The unit profile is specific to this known ERA5 dataset schema. It is not a generic mapper for arbitrary provider payloads. The source artifact's model/provider metadata is validated before mapping.

## Calendar policy
The stored climatology has 365 rows. In leap years, February 29 maps to the arithmetic mean of the February 28 and March 1 normal rows. Dates after February 29 map back to the corresponding 365-day climatology index, so the calendar remains aligned.

## Tests added
- Exact-date normal mapping and source provenance.
- Leap-day averaging and correct March date alignment.
- Fail-closed behavior for unknown region, wrong model (including ERA5-Land), and invalid dates.

## Current limitation
Temperature central estimates and wet-day-frequency climatological tendencies can now be supplied from stored normals. The source does not include high/low standard deviations, so calibrated temperature spread is still unavailable. Existing estimator envelopes remain explicitly uncalibrated planning ranges. No daily rainfall amount or daily rain probability is inferred.

## Scope
No UI connection, production activation, production branch changes, deployment, station data, ERA5-Land, or SEAS5 hindcast.
