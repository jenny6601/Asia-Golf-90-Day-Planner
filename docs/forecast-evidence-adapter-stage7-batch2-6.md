# Stage 7 Batch 2.6 — Strict forecast evidence adapter

## Purpose
Introduce a pure normalization boundary between provider payloads and the D17–D90 estimator. This is a schema and provenance gate, not a provider integration or UI change.

## Accepted contracts
- Daily climate normal: exact local calendar date, explicit source and source version, and per-field units. Temperature statistics require Celsius-compatible units; wet-day frequency requires percent. Sample years are retained only as a positive integer.
- Weekly signal: explicit validFrom/validTo dates, source/version, and units. Temperature anomaly is normalized only from Celsius. Wet-day frequency anomaly is normalized only from explicit percentage-point units.
- Monthly signal: exact YYYY-MM month key, source/version, and units, with the same normalized signal fields.

## Deliberately not converted
Precipitation anomaly amount and EFI are retained as separate source diagnostics. Neither is converted into wet-day frequency anomaly or daily rain probability. Missing or incompatible units yield null normalized values. Malformed periods or missing provenance cause the evidence row to be rejected.

## Scope and safety
- No fetches, station sources, ERA5-Land or SEAS5 hindcast.
- No change to the production branch, production UI, ranking, or deployment.
- This adapter does not infer weekly validity windows or expand monthly values into daily rainfall.
- Provider-specific mappings remain a separate task after their actual payload units and period semantics are verified.

## Tests
Seven tests cover exact-date normals, provenance and unit rejection, weekly boundaries, monthly keys, precipitation/EFI preservation, percentage-point semantics, and batch filtering.
