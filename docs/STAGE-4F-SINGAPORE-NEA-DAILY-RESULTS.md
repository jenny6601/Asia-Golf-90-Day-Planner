# Stage 4-F — Singapore NEA official daily gauge pilot results

## Execution
- Workflow: https://github.com/jenny6601/Asia-Golf-90-Day-Planner/actions/runs/48719895457
- Result: success
- Python data-engine tests: success — https://github.com/jenny6601/Asia-Golf-90-Day-Planner/actions/runs/48719895565
- Node tests: success — https://github.com/jenny6601/Asia-Golf-90-Day-Planner/actions/runs/48719895460
- Preview build validation: success — https://github.com/jenny6601/Asia-Golf-90-Day-Planner/actions/runs/48719895584
- Branch: `asia-eight-country-shared-engine`
- Artifact: `stage-4f-nea-singapore-daily`, artifact ID `16490196161`

## Actual official dataset retrieval
- Source: Singapore NEA / data.gov.sg
- Dataset ID: `d_03bb2eb67ad645d0188342fa74ad7066`
- Dataset period: 2009-01 through 2017-11
- Raw rows retrieved: 2,859
- Station names matched to the official MSS station register: 1
- Accepted rainfall rows: 2,754
- Missing rainfall rows: 105
- Unknown station rows: 0
- Matched station: **Admiralty**, coordinates 1.4439 N, 103.7854 E
- First accepted date: 2009-01-22
- Last accepted date: 2017-11-19
- Nominal official station daily rainfall record period in MSS station register: Jan 2009-current

Important correction: this public data.gov.sg dataset does **not** contain Changi records. It contains Admiralty only. The official MSS station register separately shows Changi daily rainfall records from Jan 1981-current, but those records are not present in this particular downloadable dataset. Therefore do not attribute the dataset rows to Changi or assume this pilot verifies Changi.

## ERA5 same-ISO-date diagnostic
The accepted Admiralty rows paired with ERA5 `SG-ISLAND-01` on 2,754 dates.

| Metric | Result |
|---|---:|
| Paired days | 2,754 |
| Hits | 1,146 |
| Misses | 50 |
| False alarms | 1,112 |
| Correct dry | 446 |
| POD | 0.958 |
| FAR | 0.492 |
| CSI | 0.497 |
| MAE | 7.86 mm/day |
| Mean bias (ERA5 - NEA) | +0.61 mm/day |

Wet-day threshold: 1.0 mm/day.

## Interpretation
1. High POD means ERA5 detected most NEA wet days in this matched sample.
2. FAR of 0.492 remains high: almost half of ERA5 wet-day detections were not wet according to Admiralty on the matched date.
3. CSI of 0.497 is a useful diagnostic but is not directly comparable with the previous full-period GHCN Changi CSI of 0.429 because the station and evaluation period differ.
4. The mean rainfall bias is modestly positive (+0.61 mm/day), while MAE remains substantial (7.86 mm/day). Wet-day event detection and rainfall-amount error tell different stories.
5. The NEA public dataset spans only 2009-2017, not 1991-2020. It cannot replace the full 30-year reference.
6. The dataset page does not document the exact 24-hour accumulation cutoff. The comparison is same-ISO-date only; daily boundary remains `not-harmonized`.

## Decision
- Admiralty is a useful independent national-source pilot and should be retained for Singapore sensitivity checks.
- Do not approve it as the final regional reference yet.
- Do not infer the Changi result from Admiralty.
- Next obtain the MSS station-specific Changi daily records (the station register lists records from 1981 onward) and confirm daily cutoff/timezone.
- Compare Admiralty and Changi against the same ERA5 dates after Changi data are lawfully available.
- No station approval, forecast bias correction, model input, engine integration, UI change, main merge or production deployment.

## Data and provenance
The data.gov.sg dataset is published under the Singapore Open Data Licence. The current MSS historical daily portal updates monthly and provides a station list with parameter-specific record periods. The station coordinates and record-period cross-check were taken from the official MSS Station Records PDF. All fetched daily observations remain in the temporary workflow artifact; no raw national observation file is committed to the repository.
