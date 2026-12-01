# Stage 7 Batch 2.12 — Eight-country regional seasonal provider adapter

## Purpose
Provide a reusable, bounded-concurrency data adapter for the exact 80 registered subregions. This stage moves the seasonal evidence path from a course-specific helper to a regional climate representative point, without connecting it to the production UI or enabling forecast publication.

## Input eligibility
Each region must:
- Belong to one of JP, KR, CN, VN, TH, MY, SG, ID.
- Have a unique ID prefixed by its country code.
- Have `regionalClimateEligible === true`.
- Have finite latitude/longitude and a non-empty timezone in `candidateCoordinates`.

The current registry audit confirms 80/80 regions satisfy these input requirements, with no missing coordinates or duplicate representative points.

## Adapter behavior
`fetchRegionalSeasonalEvidence(region)`:
1. Uses the region's approved representative point and timezone.
2. Calls the existing Open-Meteo Seasonal Forecast API adapter.
3. Preserves the API-returned weekly/monthly unit dictionaries and model ID.
4. Normalizes weekly EC46 and monthly SEAS5 operational forecast evidence through the strict evidence adapter.
5. Returns independent weekly/monthly coverage and source metadata.
6. Leaves unusable periods empty and marks the region partial or unavailable.

`fetchRegionalSeasonalBatch(regions)`:
- Accepts at most 80 unique regions.
- Defaults to four concurrent requests; configurable from 1 to 8.
- Preserves input order in the result.
- Isolates individual region failures rather than aborting the whole batch.
- Returns per-region statuses and aggregate complete/partial/unavailable counts.

## Tests
- Single Okinawa region mapping.
- Full 80-region / eight-country batch with bounded concurrency.
- Provider failure isolation.
- Rejects unapproved representative points and duplicate IDs before network access.
- Confirms weekly and monthly model families remain separately tagged.

All network tests use mock provider responses. No live 80-region forecast was fetched during this stage.

## Operational limitations
- The official seasonal API describes these outputs as 36 km area guidance, not bias-corrected point forecasts. They indicate broad warmer/colder/wetter/drier tendencies, not deterministic golf-course daily weather.
- Weekly data is only accepted when the verified seven-day Monday-aligned period contract is present.
- Monthly SEAS5 is a monthly forecast signal, not a daily precipitation forecast.
- No daily rainfall amount, daily rain probability, or deterministic weather code is derived from weekly/monthly signals.
- The batch output is not yet wired into the D17-D90 forecast engine or user interface.
- No caching, freshness expiry, retry policy, or persistent snapshot publishing is activated yet; these require a separate validation stage.

## Scope exclusions
No UI modification, main-branch change, production deployment, station data, ERA5-Land, or SEAS5 hindcast. Production activation, recommendation ranking and publication remain disabled.
