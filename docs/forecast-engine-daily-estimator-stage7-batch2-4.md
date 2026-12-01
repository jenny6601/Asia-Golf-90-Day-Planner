# Stage 7 Batch 2.4 — Conservative Daily Estimator

## Scope and safety boundary

This batch adds a pure, offline estimator for D17–D90. It is not connected to provider APIs, station observations, the application UI, recommendation ranking, or production data flow. The formal `main` branch is unchanged.

Explicit exclusions remain in force:
- No ERA5-Land.
- No SEAS5 hindcast.
- No station-source integration.
- No production UI or production branch changes.

## Daily estimation method

### D17–D45
For each local calendar date and region:
1. Start with that date's regional daily climate normal (daily mean high/low temperature and wet-day frequency).
2. Apply only a normalized weekly temperature anomaly in °C to the daily high/low baseline.
3. Apply only a normalized wet-day-frequency anomaly in percentage points to the climatological wet-day frequency.
4. Do not distribute weekly precipitation totals, weekly wet-day counts, or weekly rain probabilities across individual dates.

### D46–D90
Use the same daily baseline structure, but only the corresponding monthly anomaly signal is eligible. A weekly signal is not substituted for a missing monthly signal.

## Output semantics

- High/low temperatures are estimated daily climatological tendencies, not deterministic forecasts.
- Wet-day frequency is a broad climatological frequency tendency; it is never a date-specific daily rain probability.
- Daily precipitation amount, weather code, and deterministic weather label remain null unless a future validated method explicitly supports them.
- Confidence is separate from weather risk. D17–D45 is capped at low; D46–D90 is capped at very low.
- Temperature and wet-day-frequency ranges are transparent planning envelopes, explicitly marked uncalibrated. They are not prediction intervals or probabilities.
- Missing source evidence remains visible. Baseline-only output is partial, not complete.
- Ranking eligibility and production activation remain false.

## Normalized input contract

The estimator accepts one date-specific climate normal:
- `highMeanC`, `lowMeanC`
- optional `highStdC`, `lowStdC`
- optional `wetDayFrequencyPct`
- optional `sampleYears`

The eligible weekly or monthly anomaly object may contain:
- `temperatureAnomalyC`
- `wetDayFrequencyAnomalyPp`

These names define units. Upstream adapters must normalize and validate units before calling the estimator. Ambiguous generic anomaly fields must not be passed through.

## Files and verification

- `assets/js/daily-estimator.js`: pure estimator.
- `tests/daily-estimator.test.js`: horizon, signal isolation, missing-data, bounds, uncertainty, and validation tests.

This batch intentionally stops before wiring the estimator into the 80-region orchestration. The next batch should add a controlled adapter from the canonical weekly/monthly signal and date-specific climate-normal contracts into this estimator, then run full 80-region × 90-day coverage tests. No UI integration is part of that work.
