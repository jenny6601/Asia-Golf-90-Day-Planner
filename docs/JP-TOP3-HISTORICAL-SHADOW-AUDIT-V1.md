# Japan Monthly Top 3 Historical Climatology Shadow Audit V1

Generated from the preview-branch forecast build on 2026-12-01.

## Scope

- Forecast engine: `asia-eight-country-regional-monthly-trip-v2`
- Historical reference: Open-Meteo Historical Weather API, ERA5 reanalysis, 1991–2020
- Historical archive coverage: 30 completed Japan regions out of 79 active regions overall
- Recommendations compared: 177 Top 3 windows across 22 Japan regions and 120 region-month rows
- Trip format: 5 days / 4 nights; golf on trip days 2–4
- Rain day threshold: daily precipitation >= 1 mm
- Japan freeze screen: any golf day with historical Tmin < 0°C is freeze-affected

## Main findings

| Shadow metric | D17–D45 | D46–D90 | Total |
|---|---:|---:|---:|
| Recommended windows | 90 | 87 | 177 |
| Mean historical dry-triplet frequency for the exact calendar dates | 33.44% | 19.16% | — |
| Mean historical freeze-affected frequency for the exact calendar dates | 28.78% | 38.31% | — |
| Candidates with historical freeze frequency >= 50% | 27 | 36 | 63 |
| Candidates with historical freeze frequency >= 80% | 8 | 15 | 23 |
| Candidates drier than their region-month baseline | 39 | 53 | 92 |

The D17–D45 and D46–D90 averages describe the different calendar dates selected in this forecast cycle. They are not a comparison of forecast skill by lead time.

## Highest freeze-frequency examples

| Region | Month | Recommended rank | Trip start | Historical same-date freeze frequency |
|---|---|---:|---|---:|
| JP-CHB-NAGOYA-GIFU | 2026-12 | 1 | 2026-12-26 | 100.00% |
| JP-CHB-NAGOYA-GIFU | 2027-02 | 1 | 2027-02-16 | 96.67% |
| JP-KNT-TOCHIGI-NASU | 2027-02 | 1 | 2027-02-06 | 96.67% |
| JP-KNT-TOCHIGI-NASU | 2027-01 | 2 | 2027-01-11 | 93.33% |
| JP-THK-MIYAGI-SENDAI | 2027-02 | 2 | 2027-02-09 | 90.00% |

These are historical analog frequencies for the same month/day triplets across the available historical years. They are not a forecast that those future dates will freeze.

## Interpretation and limits

1. This is a climatological consistency check, not a D17–D90 forecast backtest. ERA5 reanalysis is not independent station observation data and is not archived forecast initialization data.
2. The historical archive has no snowfall variable. Forecast-side Japan/Korea snowfall exclusion remains a separate rule.
3. A high historical freeze frequency is a warning that the Top 3 ranking should be reviewed against temperature evidence; it does not automatically prove that the current future forecast has Tmin below 0°C.
4. Ranking weights and production UI were not changed. The shadow audit is diagnostic only.
5. Results apply only to the 30 completed Japan archives. They must not be extrapolated to the other seven countries.

## Artifact

The machine-readable report is published as the GitHub Actions artifact `japan-top3-historical-shadow-audit` from run [46771032121](https://github.com/jenny6601/Asia-Golf-90-Day-Planner/actions/runs/46771032121).

