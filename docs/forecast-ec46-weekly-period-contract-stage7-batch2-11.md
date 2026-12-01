# Stage 7 Batch 2.11 — EC46 weekly period-axis contract repair

## Finding
The previous strict evidence adapter rejected Open-Meteo weekly signals when the payload did not include an explicit `validTo`. That was safe against fabricated windows, but it blocked the actual API response shape.

The official Open-Meteo Seasonal Forecast documentation identifies weekly data as model-computed weekly signals and distinguishes EC46 (up to 46 days) from SEAS5 monthly outlooks. The Open-Meteo server implementation constructs its weekly time range with a fixed `dtSeconds: 7 * 24 * 3600` and aligns its start to Monday. Based on that documented provider contract, a weekly start date represents a seven-day period beginning Monday.

## Implemented repair
`validateSeasonalSection(..., "weekly")` now adds an inclusive `validTo` date only when:
- Every weekly timestamp is a valid calendar date.
- Every weekly timestamp starts on Monday.
- Every adjacent timestamp is exactly seven days apart.
- Numeric weekly signal fields are present and aligned to the time axis.

For a verified axis, `validTo = validFrom + 6 days`. The returned weekly section records:
`periodEndDerivation: "open-meteo-documented-weekly-7-day-axis"`.

If the axis is not Monday-aligned or has an irregular interval, the adapter does not invent period ends. It leaves `validTo` absent and marks the weekly section reason as `unverified-weekly-cadence`; the strict normalizer then rejects those weekly rows.

The strict evidence adapter preserves the derivation method in source provenance and continues to tag the weekly model family as ECMWF-EC46. Monthly records remain tagged ECMWF-SEAS5.

## Tests added
- Correct inclusive end dates for a Monday-aligned weekly axis.
- Fail-closed behavior for non-Monday or irregular weekly axes.
- Provenance preservation for the derivation method.
- End-to-end test from `fetchCourseSeasonalForecast` output into `normalizeOpenMeteoSeasonalPayload`.

## Important limitations
- This repairs the weekly time-period contract only. It does not assert that the API has returned fresh or valid numerical signals for every region/date.
- The test payloads are fixtures, not live forecasts.
- Open-Meteo documents these forecasts as 36 km area guidance, not bias-corrected point forecasts. They should guide broad warmer/colder/wetter/drier tendencies, not be treated as precise golf-course daily weather.
- No weekly precipitation anomaly is converted into daily rainfall amount or daily rain probability.
- The current production UI is not connected to this development adapter.

## Scope exclusions
No production UI change, main-branch update, deployment, station data, ERA5-Land, or SEAS5 hindcast. SEAS5 here refers only to the operational seasonal forecast model family.
