# Stage 7 Batch 2.7 — Provider schema and source-mapping audit

## Decision
The current Open-Meteo Seasonal Forecast response can provide a safe monthly temperature-anomaly mapping when its returned unit dictionary is present. Its weekly section cannot currently be assigned a validated valid-period end from the response fields retained by this repository. Weekly rows therefore remain rejected by the strict adapter unless an explicit validTo array is supplied. No weekly period is inferred from the next timestamp.

## Provider contract observed in repository
- Request endpoint: Open-Meteo Seasonal Forecast API.
- Requested model: ecmwf_seasonal_seamless.
- Requested units: temperature=celsius, precipitation=mm.
- Raw payload unit dictionaries: weekly_units and monthly_units.
- Weekly and monthly arrays retain time axes and variable arrays.
- The course-level response previously discarded unit dictionaries; B2.7 now preserves weeklyUnits, monthlyUnits and modelId in fetchCourseSeasonalForecast.
- The adapter accepts both raw snake_case unit keys and preserved camelCase unit keys.

## Safe field mapping

| Provider field | Normalized field | Rule |
|---|---|---|
| weekly/monthly temperature_2m_anomaly | temperatureAnomalyC | Accept only when returned unit is Celsius-compatible |
| precipitation_anomaly | precipitationAnomaly | Preserve numeric value and returned unit; never convert to wet-day frequency |
| precipitation_efi | precipitationEfi | Preserve as independent relative anomaly diagnostic |
| wet-day frequency anomaly | wetDayFrequencyAnomalyPp | Not supplied by the current provider field set; remains null |
| weekly time | validFrom | Date only; validTo must be explicit |
| monthly time | month | Accept YYYY-MM or first day YYYY-MM-01 only |

The provider documentation describes the Seasonal Seamless model as EC46 for the first 46 days and SEAS5 afterwards; weekly signals are based on EC46 and monthly signals on SEAS5. This is operational forecast-model composition, not use of SEAS5 hindcast. The provider also describes these products as regional-scale signals and warns they are not bias-corrected or precise local-course forecasts.

## Existing repository data gaps
1. `regional-daily-evidence.js` carries legacy fields such as `temperatureAnomaly`, `precipitationAnomaly`, `rainFrequency` and `highMean`, but those rows do not embed per-field unit metadata. They cannot be passed directly into the strict normalized contract without a trusted provenance/unit envelope.
2. `public/data/long-range/era5-1991-2020-normals.json` returned empty content from the repository file fetch. The loader in `long-range-api.js` expects an 80-region dataset with 365 daily rows per region. This baseline artifact therefore requires an actual repository/runtime verification before it can be treated as available.
3. `config/global/regional-climate-data-plan.json` describes an older ERA5-Land/station plan. It is not used as an input by this adapter and must not be interpreted as authorization to download ERA5-Land or ingest stations.

## Changes in B2.7
- Added `normalizeOpenMeteoSeasonalPayload` to map raw or preserved seasonal payloads through the strict normalizers.
- Added model-family provenance labels: weekly EC46 and monthly SEAS5 for the Seasonal Seamless product.
- Weekly records without explicit end dates are rejected; quality diagnostics count these rejections.
- Monthly records are mapped only with a valid month key and declared temperature units.
- Preserved provider unit dictionaries and model identifier in `fetchCourseSeasonalForecast`.
- Corrected date/month validation regex escaping in the strict adapter.

## Scope
- No UI, production branch, deployment, station data, ERA5-Land, or SEAS5 hindcast changes.
- No conversion of precipitation anomaly or EFI to daily rainfall or wet-day-frequency anomaly.
- No activation of the D17-D90 estimator in the application.
