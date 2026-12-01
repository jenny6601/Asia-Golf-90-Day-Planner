# Stage 7 Batch 2.5 — Daily Estimator Orchestration Integration

## Delivered

The canonical `buildForecastPlan` orchestration now calls `estimateRegionalDailyOutlook` for D17–D90 records when:
- a date-specific regional climate normal exists; and
- no upstream daily estimate has already been supplied.

An explicitly supplied daily estimate retains precedence. D01–D16 behavior is unchanged.

## Evidence matching

- D17–D45 may consume only a weekly signal whose validity interval covers the local date.
- D46–D90 may consume only a monthly signal matching the local calendar month.
- The accepted normalized anomaly fields are `temperatureAnomalyC` and `wetDayFrequencyAnomalyPp`.
- Ambiguous legacy names such as `temperatureAnomaly` or `precipitationAnomaly` are not interpreted as normalized signals.
- Climate normals are matched by the exact local date.

## Output and missing-data behavior

- The record identifies whether its daily estimate came from an upstream daily estimate or `regional-daily-estimator-v1`.
- A daily baseline without the required horizon signal is `partial`, not `available`.
- Missing daily climate normals do not invoke the estimator.
- No daily rain probability, rainfall amount, or deterministic weather code is fabricated.
- The existing non-ranking and non-production activation guards remain in place.

## Coverage verification added

The coverage tests exercise all 80 registered regions over the 90-day sequence:
- 16 operational forecast days remain outside the long-range estimator.
- 29 weekly-signal days use D17–D45 inputs.
- 45 monthly-signal days use D46–D90 inputs.
- All 5 Okinawa subregions remain distinct through the existing registry coverage test.
- A separate test confirms that a missing monthly signal cannot borrow a weekly signal and remains partial.

The tests are committed to the development branch. GitHub Actions execution status must be checked before treating this batch as CI-accepted.

## Exclusions remain unchanged

No station-source integration, ERA5-Land, SEAS5 hindcast, production branch change, UI modification, or production deployment is part of this batch.
