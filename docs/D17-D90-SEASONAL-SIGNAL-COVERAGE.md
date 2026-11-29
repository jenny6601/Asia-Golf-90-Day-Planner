# D17-D90 Seasonal Signal Coverage

## Purpose

Keep ERA5 historical-baseline coverage separate from live ECMWF seasonal-signal coverage. A date represented by an ERA5 normal is not evidence that EC46 or SEAS5 supplied a forecast signal.

## Current source boundary

Open-Meteo documents EC46 weekly products as available up to six weeks ahead. The live 80-region artifact generated on 2026-11-29 contains four EC46 weekly periods with populated signal fields:

- D17-D22
- D23-D29
- D30-D36
- D37-D43

The following D44-D45 period is retained in the output structure for continuity and historical context, but its five seasonal fields are all null. It must be classified as **historical baseline only / seasonal signal unavailable**, not as an EC46 forecast.

SEAS5 monthly signals are present for D46-D64 and D65-D90 in the inspected artifact.

## Verified artifact snapshot

Run #2: `46258258436`  
Artifact: `asia-80-region-d17-d90-outlook`  
Artifact ID: `15308409486`

- 80/80 regions built; 0 failed regions.
- D17-D45: historical baseline represented for 2,320/2,320 region-days; EC46 seasonal signals populated for 2,160/2,320 region-days (93.10%).
- D44-D45: 160 region-days have no EC46 seasonal signal (80 regions × 2 days).
- D46-D90: SEAS5 seasonal signals populated for 3,600/3,600 region-days (100%).

These are data-availability measurements, not forecast-accuracy or skill scores.

## Validation command

```bash
node scripts/validate_asia_80_region_d17_d90.mjs \
  artifacts/asia-80-region-d17-d90-outlook.json \
  artifacts/asia-80-region-d17-d90-validation.json
```

The report returns one of:

- `STRUCTURAL_ERROR`: missing/duplicate regions, wrong country distribution, or incomplete region rows.
- `PARTIAL_SEASONAL_SIGNAL`: structure is sound but one or more forecast periods lack seasonal model values.
- `FULL_SEASONAL_SIGNAL`: all expected seasonal signals are present.

Never fill missing seasonal values with ERA5 values, zeroes, interpolation, or another model without explicitly recording a separate source.

## Source

Open-Meteo Seasonal Forecast API documentation states that weekly weather variables are provided by EC46 up to six weeks ahead, while monthly data is provided by SEAS5. See https://open-meteo.com/en/docs/seasonal-forecast-api.
