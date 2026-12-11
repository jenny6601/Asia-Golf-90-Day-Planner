# Stage 4-H — JMA official daily observation ingestion readiness

## Status

`ingestion-ready-awaiting-official-csv-export`

Development branch: `asia-eight-country-shared-engine`

Latest test run: [JMA CSV Normalizer Tests #48722305337](https://github.com/jenny6601/Asia-Golf-90-Day-Planner/actions/runs/48722305337) — **success**.

No official daily observation files have been imported in this stage. This is a parser and audit-readiness milestone, not a completed station-data validation.

## Existing station inventory

The existing JMA inventory contains:
- 37 Japan subregions.
- 366 candidate station-region rows.
- 103 unique priority stations.
- 0 stations with verified daily data.
- 0 approved stations.
- 0 weather-ingestion activations.

Station-history metadata coverage is not a substitute for actual daily observation completeness. Every station remains pending until its ObsDL daily CSV has been audited.

## Japan-wide audit scope (Okinawa included)

Okinawa does **not** run as a separate validation pipeline or independent operating mode. It remains part of the Japan JMA workflow, using the same CSV schema, quality rules, 1991–2020 baseline, ERA5 comparison method and station-approval gates as every other Japanese subregion. Its subregion identifiers remain available only to preserve geographic coverage and regional representativeness.

The existing Japan-wide priority queue already includes Okinawa stations. Include these six high-priority candidates in the same first Japan-wide export batch:

| JMA station ID | Official name | Intended coverage |
|---|---|---|
| 91107 | 名護 (Nago) | Okinawa main island north / central |
| 91241 | 糸数 (Itokazu) | Okinawa main island north / central / south |
| 93041 | 宮古島 (Miyakojima) | Miyako / outer islands |
| 94101 | 大原 (Ohara) | Yaeyama |
| 91197 | 那覇 (Naha) | Okinawa main island north / central / south |
| 94081 | 石垣島 (Ishigakijima) | Yaeyama |

These are first-batch candidates, not approved reference stations. They are not a separate Okinawa batch or workflow. The full Japan priority queue remains 103 stations across 37 subregions; audit and rank all stations under one shared Japan process.

## Official JMA export contract

Use the official [JMA Past Weather Data Download (ObsDL)](https://www.data.jma.go.jp/risk/obsdl/) portal.

For each station, export daily values for 1991-01-01 through 2020-12-31:
- Daily precipitation total (降水量の日合計 / 降水量の合計, as exposed by the selected station and interface).
- Daily maximum temperature.
- Daily minimum temperature.

Export options:
- One station per CSV.
- Include values requiring caution so quality codes remain available.
- Include all periods and retain the homogeneity number.
- Use numeric CSV output so quality and homogeneity metadata are separate fields.
- Keep the original downloaded file and name the working copy with the JMA station ID, e.g. `91197.csv`.

JMA documents the CSV as a multi-row header containing station, element and optional metadata columns. The normalizer supports this layout and fails closed on unknown or duplicate daily records.

## Quality and daily-boundary rules

JMA quality codes are preserved:
- 8: normal value.
- 5: quasi-normal value.
- 4: insufficient-data value.
- 2: suspicious value.
- 1: missing.
- 0: not an observation/statistical item.

Only quality code 8 is eligible for strict coverage and strict station-day comparison. Codes 5/4/2/1/0 are not silently promoted to valid observations.

JMA states that current daily precipitation and daily maximum/minimum temperatures use a 24:00 JST day boundary. Older historical periods can have different boundaries, but the target baseline here is 1991-2020. Preserve this boundary metadata in the audit.

Rainfall display semantics must not be flattened:
- At meteorological observatories, `-` means no precipitation.
- `0.0` can mean no precipitation or precipitation below 0.5 mm.
- AMeDAS expresses no precipitation as 0 mm.
- The normalizer converts a JMA dash or explicit no-phenomenon flag to 0 only when the associated quality code is 8. Missing values remain missing.

## Parser and audit hardening completed

The development branch now:
1. Normalizes whitespace in Japanese CSV header labels correctly.
2. Accepts the JMA daily precipitation label variant `降水量の日合計`.
3. Writes normalized JSON with a real newline terminator.
4. Converts JMA dash/no-phenomenon rainfall to zero only with normal quality metadata.
5. Includes regression tests for the label variant, whitespace handling and dash semantics.
6. Daily audit recognizes the `降水量の日合計` label and the precipitation phenomenon-no-occurrence metadata column.
7. Strict coverage requires both quality code 8 and a valid numeric observation. A quality code 8 paired with a blank/unparseable value is not counted as a valid day.
8. Annual 80% coverage uses the exact number of calendar days in each year, including leap years.
9. JMA precipitation `-` or no-phenomenon code is normalized to 0 only with normal quality code 8.

The JMA CSV ingestion and daily-audit regression workflow passed at run #48722305337.

## Next required input and acceptance gates

The next operation is to import the first Japan-wide batch of station CSV exports (including the six Okinawa candidates above) and run:
1. Daily record count and duplicate-date audit.
2. PRCP/TMAX/TMIN strict quality-8 coverage for the complete 10,958-day period.
3. Per-year coverage and missing-value distribution.
4. Homogeneity-number changes and station-history/relocation cross-check.
5. Comparison against ERA5 daily values only after station-day quality checks. The current legacy comparison script/config still points to ERA5-Land and is explicitly blocked; do not run it or use its output. A separate ERA5 (not ERA5-Land) daily adapter/mapping must be completed first.
6. Regional representativeness review across all Japan subregions, including Okinawa, before any station approval.

A station must not be approved solely because its metadata claims full-period coverage. No bias correction or forecast-engine ingestion is enabled by this stage.

## Guardrails

- No scraping or repeated automated requests to ObsDL.
- No use of ERA5-Land or SEAS5. Existing legacy ERA5-Land comparison files are not valid inputs for this stage.
- No production UI changes, deployment, or merge to `main`.
- No station approval or rainfall bias correction before the complete audit.
