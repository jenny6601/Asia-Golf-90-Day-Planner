# Phase 1: Station-independent multi-source weather architecture

## Decision

Phase 1 proceeds without requiring the five Okinawa JMA 1991–2020 station CSV files. Existing station acquisition manifests, parsers and audit work are retained for optional future validation, but station acquisition is not a Phase 1 activation dependency.

The Phase 1 data foundation is:

- ERA5 1991–2020 daily normals for the 80 regional representative points.
- ECMWF seasonal seamless output through Open-Meteo: EC46 weekly signals for D17–D45 and SEAS5 monthly signals for D46–D90.
- Existing Open-Meteo daily/hourly forecast for D01–D16.
- Visual Crossing and Foreca as independent short-range comparison sources, subject to native horizon, credential handling, time alignment and licence constraints.

## Important source boundary

Visual Crossing and Foreca are short-range sources. They must not be extrapolated into D17–D90.

- Visual Crossing pilot: up to 15 days.
- Foreca pilot: hourly up to 7 days and daily up to 14 days.
- D15–D16: Foreca is outside its pilot horizon; Visual Crossing may be used only when the actual response contains the date.
- D17–D45: EC46 weekly signal + ERA5 climatology.
- D46–D90: SEAS5 monthly signal + ERA5 climatology.

## Current evidence

The 80-region seasonal API audit (GitHub Actions run 46227738323) returned 80/80 successful requests, 0 failures and 80/80 usable regions. For the audited D17–D45 window, all 80 regions had 4 of 5 expected weekly periods with numeric coverage (80%). For D46–D90, all 80 regions had 2 of 2 expected monthly periods (100%). This demonstrates API availability and data coverage, not forecast accuracy or calibrated skill.

The Asia app currently contains Open-Meteo short-range and seasonal adapters, ERA5 80-region static-normal loading, and the daily climate outlook / five-day recommendation modules. The Asia app does not yet contain Visual Crossing or Foreca adapters. Asia now has its own private 80-region VC/Foreca collector (`scripts/collect_asia_short_range_sources.py`) that reads the 80 approved representative points from `config/global/courses.json`; it does not reuse Taiwan's 57-course registry. The collector has unit tests and a manual-only private workflow. Live provider retrieval is still pending the required repository secrets and a deliberate workflow run.

## VC and Foreca handling

Visual Crossing credentials must remain server-side in a GitHub Actions secret; never place API keys in browser code.

Foreca's existing pilot explicitly keeps raw output in a private workflow artifact until its licence permits broader distribution. Therefore, do not publish raw Foreca forecast data to a public Git branch/cache or expose it to the browser until redistribution rights are confirmed. Foreca may remain a private comparison/verification input in the meantime, subject to the provider agreement.

## Fusion policy

The initial implementation stage is parallel comparison, not unverified automatic weighting. Normalize each source to the regional point's IANA timezone, reconcile provider-specific precipitation accumulation windows, preserve source-level values and provenance, and keep missing values null. Do not use source weights until paired verification has sufficient samples. Keep source coverage, inter-provider agreement and actual forecast skill as separate measures.

## Non-negotiable boundaries

- Eight countries and 80 regional subregions only; Okinawa remains separate.
- One representative climate point per subregion; no need to create per-course climate records.
- Do not modify App UI, CSS or interaction flow.
- Do not alter D01–D16 display or existing weights during the initial comparison stage.
- Do not describe D17–D90 as deterministic daily forecasts or display uncalibrated daily rain probabilities.
- No production branch push or deployment as part of this audit/engineering branch.
- Station observations remain optional future independent validation, not a Phase 1 prerequisite.

## Activation checklist

1. Validate the static ERA5 80-region normals file and each region's sample coverage.
2. Recheck weekly and monthly ECMWF data coverage per region; preserve missing periods.
3. Run the Asia-specific VC and Foreca short-range collectors for the 80 regional representative points after confirming both provider secrets are configured.
4. Keep secrets server-side and resolve Foreca redistribution/licensing before public delivery.
5. Align local timestamps and precipitation accumulation periods across sources.
6. Run automated tests for missing fields, stale caches, duplicate timestamps, unit conversion and horizon cutoffs.
7. Keep forecast risk separate from confidence and do not upgrade forecast confidence without hindcast evidence.
8. Review the complete output without changing the current UI, then request separate authorization before production deployment.
