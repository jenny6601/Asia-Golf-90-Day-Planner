# Stage 4-D — ERA5 × GHCN annual/monthly rainfall validation results

## Execution
- Workflow run: https://github.com/jenny6601/Asia-Golf-90-Day-Planner/actions/runs/48718431821
- Status: success
- Unit tests: success (https://github.com/jenny6601/Asia-Golf-90-Day-Planner/actions/runs/48718431779)
- Branch: `asia-eight-country-shared-engine`
- ERA5 archive: 79/79 active regions, 10,958 daily records per region, 1991-01-01 through 2020-12-31
- GHCN pilot: six active regions, seven station-region pairings (Jeju and Bangkok include alternates)
- Output artifact: `stage-4d-era5-ghcn-monthly`, run artifact ID `16489770733`

## Overall scores

Wet day threshold is 1.0 mm/day. FAR is false-alarm ratio (false alarms / all ERA5 wet-day detections). All values below are diagnostic-only and based on same-ISO-date matching.

| Region / station | Distance km | PRCP coverage | Paired days | POD | FAR | CSI | MAE mm/day |
|---|---:|---:|---:|---:|---:|---:|---:|
| Okinawa central — NAHA | 31.52 | 93.89% | 10,289 | 0.739 | 0.345 | 0.532 | 5.66 |
| Seoul capital — INCHEON | 9.72 | 50.51% | 5,535 | 0.816 | 0.206 | 0.673 | 4.09 |
| Jeju — MOKPO (baseline) | 166.90 | 57.48% | 6,299 | 0.759 | 0.340 | 0.546 | 5.93 |
| Jeju — JEJU (alternate) | 26.11 | 42.29% | 4,634 | 0.810 | 0.227 | 0.654 | 7.49 |
| Bangkok — BANGKOK METROPOLIS | 26.40 | 64.80% | 7,101 | 0.852 | 0.362 | 0.574 | 6.98 |
| Bangkok — DON MUANG (alternate) | 33.25 | 68.22% | 7,475 | 0.856 | 0.458 | 0.497 | 6.32 |
| Singapore — CHANGI | 21.48 | 94.24% | 10,327 | 0.926 | 0.556 | 0.429 | 8.52 |
| Bali — DENPASAR | 7.57 | 26.85% | 2,942 | 0.931 | 0.799 | 0.198 | 3.84 |

## Monthly findings

### Okinawa central
PRCP coverage is consistently high at 92.58%-96.24% by month. Monthly CSI ranges 0.473-0.594; there is no single month that explains the full-period score. The station remains limited under the all-element completeness rubric because TMIN completeness is lower, despite strong PRCP coverage.

### Seoul capital
PRCP coverage varies from 44.30%-65.91% by month. Monthly CSI ranges 0.520-0.773. May has the highest CSI (0.773), while January is lowest (0.520). These differences are useful diagnostics but should not be interpreted as robust seasonal conclusions because roughly half of all PRCP calendar days are missing.

### Jeju
MOKPO is 166.90 km from the Jeju regional point and is not representative. Its score must not be used as a Jeju validation verdict. JEJU is 26.11 km away and raises CSI from 0.546 to 0.654, but PRCP coverage is only 42.29%; it remains a sensitivity candidate, not an approved reference station.

### Bangkok
BANGKOK METROPOLIS has CSI 0.574 and monthly coverage 41.40%-87.22%. September and October have higher CSI (0.693 and 0.632), while January and December are lower (0.389 and 0.377). DON MUANG has better overall PRCP coverage (68.22%) and lower MAE (6.32 vs 6.98 mm/day), but higher FAR (0.458 vs 0.362) and lower CSI (0.497 vs 0.574). Do not choose between them using MAE alone.

### Singapore
PRCP coverage is high (94.24%) and monthly coverage ranges 91.40%-98.44%. However, FAR remains high across all months (approximately 0.43-0.64), while CSI ranges 0.347-0.551. This is the clearest high-coverage signal that ERA5 may be detecting too many wet days relative to this station. Daily-boundary harmonization and spatial representativeness still need review before calling it a systematic ERA5 bias.

### Bali
PRCP coverage is only 26.85%; monthly coverage is 23.47%-29.78%. Monthly CSI ranges 0.027-0.343 and FAR is 0.655-0.973. These statistics are not a reliable regional verdict because most daily observations are absent. The next action is to find a more complete national/regional gauge source, not to apply a Bali-specific correction to ERA5.

## Annual completeness and station gaps
- Okinawa: overall PRCP coverage 93.89%; missingness increases after 2000 but annual gaps are concentrated in a few years.
- Seoul: overall PRCP coverage 50.51%; many years after 2000 have less than 50% coverage.
- Jeju alternate: overall PRCP coverage 42.29%; no year reaches 80% coverage.
- Bangkok: overall PRCP coverage 64.80%; multiple years have less than 50% coverage.
- Singapore: overall PRCP coverage 94.24%; 1999 has only 23.84% annual coverage, while most other years are substantially better.
- Bali: overall PRCP coverage 26.85%; the station is inadequate for a stable 30-year validation.

## Critical methodological limitation: daily boundary
The public GHCN station inventory does not provide a verified daily precipitation accumulation cutoff for each international station. The audit therefore matches ISO calendar dates and labels the daily boundary `not-harmonized`. This is not yet a strict same-24-hour comparison. Obtain official national station metadata or daily products that document the observation cutoff and timezone before interpreting small daily timing differences.

## Decisions
1. Do not use MOKPO for Jeju regional validation.
2. Keep JEJU as a geographically better but incomplete alternate.
3. Keep both Bangkok stations as a sensitivity pair; no station is approved.
4. Treat Singapore as the highest-priority high-coverage over-detection diagnostic.
5. Do not infer Bali regional bias from DENPASAR's sparse records.
6. No station is approved, no bias correction is applied, and no observation data is fed into the forecast engine.

## Stage 4-E next
- Obtain national meteorological service gauge observations for Jeju and Bali first, then Seoul and Bangkok.
- Establish daily observation cutoffs/timezones for each station before day-level validation.
- For Singapore and Okinawa, test whether high-coverage findings persist after boundary harmonization and a second nearby station check.
- Expand validation only after station suitability and daily-boundary metadata are defensible.

No forecast-engine, UI or production changes were made. All work remains on `asia-eight-country-shared-engine`.
