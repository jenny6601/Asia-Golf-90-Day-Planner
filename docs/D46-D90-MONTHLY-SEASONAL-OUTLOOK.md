# D46-D90 monthly seasonal outlook engine

## Purpose
Summarize SEAS5 monthly seasonal diagnostics together with ERA5 1991-2020 daily climatological normals for the same calendar dates. This is an internal Phase 1 module and is not connected to the App UI.

## Output
For each monthly period intersecting D46-D90, the module reports:
- clipped period dates and lead-day bounds;
- ERA5 historical wet-day frequency, mean daily rainfall and mean high/low temperature;
- SEAS5 monthly precipitation mean/anomaly and temperature/cloud/sunshine anomalies when present;
- qualitative wet/neutral/dry tendency;
- separate ERA5 coverage and seasonal-field coverage.

The tendency uses the sign of the provider's monthly precipitation anomaly. It does not invent an unverified magnitude threshold or convert a monthly anomaly into a daily rain probability.

## Guardrails
- No daily forecast values are derived from monthly aggregates.
- Missing values remain null/unavailable.
- Historical sample coverage, seasonal signal availability and forecast skill remain separate.
- No observation-based verification is part of this phase.
- No App UI, interaction, D01-D16, production configuration or production branch changes.

## Validation
Run `node --test tests/monthly-seasonal-outlook.test.js`.
