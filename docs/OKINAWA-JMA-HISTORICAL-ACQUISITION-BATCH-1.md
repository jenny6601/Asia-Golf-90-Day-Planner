# Okinawa JMA Historical Daily Acquisition — Batch 1

## Scope

Acquire official JMA ObsDL daily CSV exports for five primary representative stations, one per Okinawa subregion, for 1991-01-01 through 2020-12-31 (10,958 calendar days).

This batch is intentionally limited to five full-element stations. The nearby Gusukube station (93051) is a supplementary precipitation-only cross-check and is not substituted for the full PRCP/TMAX/TMIN primary station.

## Station batch

| Subregion | JMA station | Distance to regional representative | Required fields |
|---|---|---:|---|
| Okinawa main island north | Nago (91107) | 8.10 km | PRCP, TMAX, TMIN |
| Okinawa main island central | Miyagijima (91166) | 18.21 km | PRCP, TMAX, TMIN |
| Okinawa main island south | Itokazu (91241) | 5.11 km | PRCP, TMAX, TMIN |
| Miyakojima | Miyakojima (93041) | 17.32 km | PRCP, TMAX, TMIN |
| Yaeyama / Kohamajima | Ohara (94101) | 14.29 km | PRCP, TMAX, TMIN |

Distances are regional proxy distances, not claims of course-sensor placement. The 25 km screening limit is a candidate filter only; station approval still requires local representativeness and station-history review.

## Official export procedure

Use the JMA [Past Weather Data Download (ObsDL)](https://www.data.jma.go.jp/risk/obsdl/) portal.

For each station, separately:

1. Select the station by its JMA station ID/name.
2. Select daily values and the period 1991-01-01 to 2020-12-31.
3. Select daily precipitation total, daily maximum temperature and daily minimum temperature.
4. Enable options to include values requiring caution and preserve quality information.
5. Include periods across observation-environment changes and preserve homogeneity numbers.
6. Download numeric CSV, one station per file.
7. Name the five files exactly `91107.csv`, `91166.csv`, `91241.csv`, `93041.csv`, and `94101.csv`.

Keep the raw CSV exports unchanged. Place them in `data/observation-stations/input/okinawa-jma-daily/`.

JMA states that ObsDL supports CSV exports for selected sites, elements and periods. This workflow deliberately does not automate repeated portal requests; obtain the five exports through the official interface and retain the original files.

## Audit after CSV receipt

Run:

```bash
python scripts/audit_jma_obsdl_daily_records.py --input-dir data/observation-stations/input/okinawa-jma-daily --output data/observation-stations/okinawa-jma-daily-record-quality-1991-2020.json
```

The existing audit counts only JMA quality code 8 as strict valid data. Codes 5, 4, 2, 1 and 0 remain separate and are not silently promoted. PRCP, TMAX and TMIN are assessed independently over the full 10,958-day period and by year.

## Approval is separate

A successful CSV parse is not station approval. Before any station can be used for the climate baseline, also cross-check official `amdmaster.index4` history, relocations, element continuity, homogeneity-number changes, missing-data coverage and regional representativeness.

Until then:
- `stationApproved=false`
- `weatherIngestionEnabled=false`
- production App and UI remain unchanged.
