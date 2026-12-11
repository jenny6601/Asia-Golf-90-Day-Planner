# Stage 4-C — ERA5 rainfall pilot findings and station suitability

## Run
- GitHub Actions run: 48718001934
- Result: success
- Branch: `asia-eight-country-shared-engine`
- ERA5 period: 1991-2020
- Wet-day threshold: 1.0 mm/day
- Outputs: `stage-4b-era5-ghcnd-pilot` workflow artifact (baseline report, alternate-station report, download manifest)

## Baseline results
| Region | Station | Distance km | PRCP coverage % | Paired days | POD | FAR | CSI | MAE mm/day |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Okinawa central | NAHA | 31.52 | 93.89 | 10,289 | 0.739 | 0.345 | 0.532 | 5.66 |
| Seoul capital | INCHEON | 9.72 | 50.51 | 5,535 | 0.816 | 0.206 | 0.673 | 4.09 |
| Jeju (baseline candidate) | MOKPO | 166.90 | 57.48 | 6,299 | 0.759 | 0.340 | 0.546 | 5.93 |
| Bangkok | BANGKOK METROPOLIS | 26.40 | 64.80 | 7,101 | 0.852 | 0.362 | 0.574 | 6.98 |
| Singapore | CHANGI INTL | 21.48 | 94.24 | 10,327 | 0.926 | 0.556 | 0.429 | 8.52 |
| Bali | DENPASAR NGURAH RAI | 7.57 | 26.85 | 2,942 | 0.931 | 0.799 | 0.198 | 3.84 |

## Alternative-station sensitivity
| Region | Alternative station | Distance km | PRCP coverage % | Paired days | POD | FAR | CSI | MAE mm/day |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Jeju | JEJU | 26.11 | 42.29 | 4,634 | 0.810 | 0.227 | 0.654 | 7.49 |
| Bangkok | DON MUANG | 33.25 | 68.22 | 7,475 | 0.856 | 0.458 | 0.497 | 6.32 |

## Interpretation
1. The Mokpo station is 166.9 km from the Jeju region and is not geographically representative. Do not use its baseline result as a Jeju validation verdict.
2. The Jeju station is geographically preferable and improves wet-day CSI from 0.546 to 0.654, but its PRCP coverage is only 42.29% and daily rainfall MAE is higher. It remains diagnostic-only.
3. Don Muang has better PRCP coverage and lower rainfall MAE than Bangkok Metropolis, but higher FAR and lower CSI. Keep both as a sensitivity pair until day-boundary and station metadata checks are complete.
4. Singapore shows high POD but also high FAR; ERA5 flags many more wet days than the station. This is an over-detection signal, not proof of a forecast bias.
5. Bali's 26.85% PRCP coverage and 2,942 paired days are insufficient for a stable 30-year conclusion. Its high POD with FAR 0.799 indicates many false alarms in the available overlap.
6. Seoul/Incheon has the best baseline CSI among these pairs, but only 50.51% PRCP coverage. Coverage and station representativeness remain limiting.
7. All stations in the audit are tier `limited`; none is approved. Same-ISO-date pairing does not harmonize daily observation cutoffs with ERA5 daily accumulation boundaries.

## Stage 4-D next actions
- Audit GHCN station metadata, daily observation cutoffs and missingness by year/month.
- Expand candidate inventory around Jeju, Seoul and Bangkok; retain a strict regional distance check.
- Add monthly/seasonal scores and wet-day frequency bias before any regional conclusion.
- Seek independent national meteorological service gauge data where GHCN coverage is inadequate.
- Keep all outputs diagnostic-only. No station approval, bias correction, engine integration, UI change, main merge or production deployment.
