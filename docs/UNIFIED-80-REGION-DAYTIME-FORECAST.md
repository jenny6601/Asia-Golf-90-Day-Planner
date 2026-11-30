# Unified 80-region daytime forecast contract

## Scope
All 80 golf-course-cluster subregions in Japan, South Korea, China, Vietnam, Thailand, Malaysia, Singapore and Indonesia use one provider pipeline and one evaluation contract. Okinawa remains an ordinary Japanese subregion only; it has no pilot status, special API, special workflow, priority validation path or separate scoring rules.

## Daytime window
All primary golf-weather summaries and suitability calculations use local course time 06:00–18:00.
- Hourly accumulation periods: 06:00 through 17:00 (12 one-hour periods); 18:00 is the exclusive end boundary.
- Temperature and other instantaneous hourly values are summarized over daytime timestamps from 06:00 through 18:00 where available.
- Every record must retain the region's IANA timezone. Never use a single country timezone assumption for Indonesia.

## Foreca three-hourly data
Foreca 3-hourly precipitation accumulation remains a 3-hour accumulation and must never be relabelled as hourly rainfall.
- Each timestamp marks the end of its 3-hour accumulation interval. The interval is calculated as [timestamp - 3 hours, timestamp].
- The provider's 3-hour grid is not necessarily aligned to local 06:00 and 18:00 boundaries. For example, UTC+9 may return 00/03/06/09/12/15/18/21, UTC+8 may return 02/05/08/11/14/17/20/23, and UTC+7 may return 01/04/07/10/13/16/19/22.
- Select all 3-hour intervals that overlap the local daytime window [06:00,18:00). Report their interval start/end times and the maximum probability among those overlapping intervals as a reference only.
- Sum precipitation into a daytime total only when the returned intervals exactly and continuously cover 06:00–18:00. If the provider grid cuts across either boundary, keep the daytime total null; do not sum partial or out-of-window intervals.
- Do not label the maximum as a mathematically combined daily probability or as the probability of rain at any time during the whole day.
- Missing intervals or fields remain missing; do not fill from another provider.

## Provider evidence and scoring
VC, Foreca and Open-Meteo remain independent evidence. The private audit workflow reads the canonical 80-region directory and records each provider's success/failure coverage independently. It compares temperature, feels-like, humidity and wind only at exact shared local timestamps; Foreca contributes 3-hourly condition samples at their associated timestamps, not hourly precipitation probabilities. If any provider is incomplete, agreement comparison is skipped but the aggregate coverage report is still uploaded. Raw provider payloads and API credentials are not published. Foreca 3-hour precipitation is summarized separately from hourly provider values. Align local timestamps and units before comparison. A provider missing a field is incomplete for that metric. No synthetic values and no silent fallback.

## Long-range horizon
17–90 day regional outlook remains a separate evidence tier from short-range hourly forecasts. It is not expanded into invented hourly data.

## Deployment guardrails
Changes are isolated to feature/unified-80-region-daytime-forecast. Do not merge to main or deploy the production site until the 80-region data pipeline, tests, cache freshness, provider coverage and preview behavior pass.