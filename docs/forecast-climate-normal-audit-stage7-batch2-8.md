# Stage 7 Batch 2.8 — Stored 80-region daily climate baseline audit

## Result
The prior concern that the stored baseline JSON was empty was caused by the repository file-fetch wrapper not rendering a large file. The Git blob itself was retrieved and parsed successfully. The file is present and contains a complete 80-region, 29,200-row dataset.

## Main baseline
- File: `public/data/long-range/era5-1991-2020-normals.json`
- Provider: Open-Meteo Historical Weather API
- Model: ERA5 reanalysis (not ERA5-Land)
- Reference period: 1991-2020
- Generated: 2026-11-29T17:31:26.739Z
- Regions: 80 / 80 complete
- Daily rows: 80 × 365 = 29,200
- Country coverage: JP 37, KR 6, CN 7, VN 6, TH 7, MY 8, SG 1, ID 8
- Exact registry ID match: 80/80; no missing or extra IDs
- Representative latitude, longitude and timezone match the canonical registry for all 80 regions
- All daily sequences are ordered 1..365
- All audited numeric temperature and precipitation fields are present
- Every date has 30 valid rain years and 30 valid temperature years; sample count is 930 for rain, high and low temperature
- Wet-day frequency values are within 0..100%; precipitation amounts and quantiles are non-negative; high mean is never below low mean in the stored rows

## Japan and Korea snow baseline
- File: `public/data/long-range/era5-1991-2020-snow-normals.json`
- Model: ERA5 reanalysis
- Reference period: 1991-2020
- Regions: 43 / 43 complete (Japan 37 + Korea 6)
- Daily rows: 43 × 365 = 15,695
- IDs exactly match the Japan/Korea subset of the canonical 80-region registry
- All sequences are ordered 1..365
- Snowfall amount is not used to derive golf suitability in this audit; the existing user policy that any snow means not playable remains separate.

## Okinawa
All five separately registered Okinawa subregions have 365-day baselines:
- JP-OKI-MAIN-NORTH
- JP-OKI-MAIN-CENTRAL
- JP-OKI-MAIN-SOUTH
- JP-OKI-OUTER-ISLANDS
- JP-OKI-YAEYAMA

## Known limitation: standard deviations are not stored
The current main normals file has highMean, lowMean, highP90 and lowP10, but does not store highStd or lowStd. The estimator can still form daily central temperature estimates and broad lead-time planning envelopes, but its normal-standard-deviation component remains unavailable. Do not manufacture standard deviations from the existing percentiles. A future adapter may either leave standard deviation null or use the documented quantiles as quantile bounds without relabelling them as standard deviations.

## Test coverage added
The new read-only test suite checks:
1. Exact 80-region registry coverage and country counts.
2. Every region's 365 ordered daily rows, completeness, sample years, sample counts, value bounds, and representative point/timezone consistency.
3. Exact 43-region Japan/Korea snow baseline coverage.
4. Five distinct Okinawa regions.
5. Explicit preservation of the missing standard-deviation fields.

## Scope
Read-only audit and test additions only. No data files were modified, no new data were downloaded, no stations were used, no ERA5-Land or SEAS5 hindcast was used, and no UI or production branch/deployment was changed.
