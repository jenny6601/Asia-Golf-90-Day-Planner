# Stage 7 Batch 2 — Forecast Engine Architecture

Status: architecture baseline / development branch only / not production activated.

## Scope and guardrails

- Product: existing Asia Golf Climate App; preserve its UI, interactions, routes, and D01–D16 behavior.
- Geography: JP, KR, CN, VN, TH, MY, SG, ID; Okinawa remains a separately addressable Japan subregion.
- One regional representative point per subregion. Course-level historical climate duplication is not part of this engine.
- No station discovery, station pairing, ObsDL/ASOS ingestion, or observation dependency in this batch.
- No ERA5-Land acquisition and no SEAS5 hindcast workflow. Historical climate baselines and forecast-model signals are separate inputs; provider/model adapters remain replaceable.
- Missing inputs stay null/unavailable. Never convert missing rainfall to zero or copy D16 values forward.
- Forecast risk and data/model confidence are separate outputs. No calibrated daily rain probability or deterministic D17–D90 claim without lead-band hindcast evidence.

## Canonical pipeline

`provider adapters → source normalization → regional daily evidence → horizon strategy → `eight-country-90-day-engine.js` → daily estimate assembly → playability advisory → snapshot/archive → verification`

The engine is a pure decision-support layer. Network acquisition, storage, UI rendering, and station observations stay outside it.

## Horizon policy

| Lead | Evidence resolution | Daily output contract | Interpretation |
|---|---|---|---|
| D01–D16 | Existing operational daily/hourly forecast | Preserve current provider records and behavior unchanged | Short-range forecast |
| D17–D41 | Extended-range weekly signals, ensemble/member spread where available, plus same-calendar-day regional climate distributions | One distinct estimated record per local date; derive coherent daily sequences conditioned on overlapping weekly signals | Daily estimates, not deterministic daily forecasts |
| D46–D90 | Monthly/seasonal multi-model signals, tercile probabilities/model agreement where available, plus regional daily climate distributions | One distinct estimated record per local date; daily sequence is a scenario distribution conditioned on monthly signals | Seasonal daily outlook, not a specific-day forecast |

D17–D18 are explicitly part of the D17–D41 transition band. They must not be filled by carrying forward D16.

## Module ownership

| Layer | Existing module(s) | Responsibility / required boundary |
|---|---|---|
| Forecast maturity | `forecast-maturity.js` | Canonical lead-band classification: D01–D16, D17–D41, D42–D45 explicit gap, D46–D90. |\n| Eight-country assembly | `eight-country-90-day-engine.js` | Assemble 90 local-date rows for all 80 subregions from short-range feed, normalized EC46/SEAS5 signals and stored daily climate normals. |
| Source adapters | `long-range-api.js`, `weather-api.js`, future provider adapters | Fetch only; return raw payload + provider/model/run/valid-period metadata. Must not rank dates. |
| Snapshot normalization | `forecast-snapshot-schema.js`, `eight-country-snapshot.js` | Validate dates, units, time zones, field alignment, region identity, null preservation and provenance. |
| Daily evidence | `regional-daily-evidence.js` | Canonical per-region/per-date input record. Keep observed forecast, weekly signal, seasonal signal and climate prior in separate fields. |
| Horizon estimation | `daily-climate-outlook.js`, `seasonal-daily-engine.js` | Produce estimated daily distributions from the matching horizon inputs. These overlapping implementations must be reconciled behind one interface; do not let both independently feed the App. |
| Confidence | `confidence-engine.js` | Confidence by horizon and variable, based on coverage, ensemble spread and later verification. Never use confidence as weather risk. |
| Playability | `playability-rules.js`, `monthly-weather-summary.js` | Apply the same safety rules to actual forecasts and estimated daily scenarios; retain the source nature of each record. |
| Trip/date ranking | `recommendation-windows.js`, `trip-date-recommendation-engine.js`, `long-range-engine.js` | Consume normalized daily advisories. Keep short-range numeric indices separate from long-range ordinal tendency until calibrated. |
| Horizon presentation adapter | `horizon-integration.js` | Combine presentation payloads without cross-horizon numeric comparison. Must not calculate weather. |
| Snapshot and verification | `eight-country-snapshot.js`, `hindcast-metrics.js`, forecast archive scripts | Persist immutable forecast vintages and later pair only matching valid dates/regions/lead times. |

## Canonical daily record

Every regional date D17–D90 must have one record with:

- Identity: schemaVersion, countryCode, subregionId, timezone, representativePointId, localDate, leadDay.
- Maturity: horizonBand, recordNature (`forecast` or `estimated-daily-outlook`), status.
- Weather: weatherCode/tendency, precipitationAmountEstimateMm, precipitationRangeMm, precipitationRiskCategory, temperatureMin/MaxEstimateC, feelsLikeMin/MaxEstimateC, optional cloud/sunshine/wind tendencies where supported.
- Uncertainty: variable-level interval/category, analogue/member count, ensemble spread where available.
- Provenance: provider, model/system, modelRunId/issueTime when exposed, retrievedAt, validPeriod, source contribution and source version.
- Decision: dailyGolfConditionsAdvisory, reasons, missingRequiredInputs.
- Confidence: separate confidenceByVariable and confidenceReason; never encode confidence as rain/playability risk.

Numeric daily rain/playability probabilities remain withheld until date-level hindcast calibration passes for the corresponding lead band and region/season. Until then use amount ranges and categorical tendencies, clearly labelled as estimates.

## Sequence generation rules

1. Use local-calendar date and the region's time zone consistently.
2. Condition daily sequences on date-of-year climate distributions and overlapping weekly/monthly model signals.
3. Preserve multi-day persistence and dependence between rainfall and temperature; do not independently randomize each day.
4. Keep member/analogue distributions and prediction intervals. A weekly/monthly aggregate must not be copied into every daily row.
5. Do not infer rain probability from rainfall amount, nor claim a daily forecast from a daily-shaped seasonal API response.
6. If a required signal or baseline is absent, return an explicit unavailable/partial record; do not silently fall back to another horizon or source.

## Integration and activation gates

- The engine remains disconnected from production UI and production ranking while this architecture is being built. The first-version assembler is `assets/js/eight-country-90-day-engine.js`; it emits 90 rows per region and preserves the four-day D42–D45 gap.
- D01–D16 output, UI, interactions, and current formal ranking weights remain unchanged.
- A single orchestrator should call the maturity classifier, horizon-specific estimator, confidence adapter and playability rules, then emit the canonical daily record.
- Archive each forecast vintage before it can be evaluated; never overwrite an older run with a newer run.
- Later verification pairs forecast vintage + local valid date + subregion + lead band against eligible independent daily observations. Calculate temperature MAE, precipitation MAE, bias, wet-day classification and playability classification separately by lead band/region/season.
- Activate a horizon only after schema, completeness, sequence-coherence, missing-data, and backtest gates pass. No automatic production deployment in this batch.

## Known implementation conflicts to resolve before orchestration

1. `forecast-maturity.js` classifies D17–D41 as weekly-trend estimates, while the current `regional-daily-evidence.js` can emit only trend-only evidence when the historical/seasonal fields are absent. It does not yet guarantee a complete daily estimate record.
2. `daily-climate-outlook.js` and `seasonal-daily-engine.js` overlap in D17–D90 daily generation but use different input/output semantics. Select one canonical estimator interface and keep the other as a source adapter or retire it only after tests prove equivalence.
3. `long-range-api.js` is Okinawa-specific in its exported regional points and uses the Open-Meteo seasonal seamless endpoint. It is not an eight-country provider abstraction.
4. `confidence-engine.js` has horizon wording/boundaries that do not match the D17–D41 / D46–D90 policy. Align it with the canonical classifier; do not raise confidence merely because data fields are present.
5. `horizon-integration.js` contains an Okinawa-specific source description. Replace it with region/provider-neutral provenance only when the adapter contract is ready.
6. The current App imports the Okinawa-oriented daily climate path directly. Keep the new orchestrator in shadow/test mode until all eight-country contract tests pass; do not change the UI or formal App wiring in this architecture step.

## Ordered implementation plan

- B2.1: freeze this contract and resolve the lead-band, confidence, and source-provenance inconsistencies.
- B2.2: implement one pure forecast orchestrator and one canonical D17–D90 daily record schema.
- B2.3: build deterministic unit/contract tests for all eight country codes, Okinawa separation, D17/D18 boundary, D45/D46 boundary, null handling, local dates, provenance and sequence continuity.
- B2.4: connect existing provider adapters behind the contract in shadow mode; no station work and no production UI changes.
- B2.5: run eight-country regional coverage/completeness checks and compare outputs against the existing engine; only then consider activation.
