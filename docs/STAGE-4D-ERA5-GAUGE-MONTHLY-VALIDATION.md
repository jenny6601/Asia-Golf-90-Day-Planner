# Stage 4-D — annual/monthly completeness and rainfall verification

## Objective
Before any ERA5 regional calibration is considered, expose station missingness by year/month and check whether ERA5 rainfall-event scores are stable across the calendar.

## Scope
Six existing subregions: Okinawa central, Seoul capital, Jeju, Bangkok, Singapore and Bali. Jeju and Bangkok include an alternate station sensitivity row. The project still covers exactly the existing eight countries and 79 active subregions.

## Method
- GHCN PRCP daily cells with value -9999 are missing; nonblank Q flags are excluded.
- Trace-flagged precipitation is retained as a valid zero-mm day and separately counted.
- Report annual and calendar-month valid-data coverage, paired-day counts, POD, FAR, CSI, mean bias, MAE and RMSE.
- Wet-day threshold remains 1.0 mm/day.
- Report station coordinates/elevation where available from the candidate inventory.
- Keep month-by-month output rather than imposing one monsoon season definition across tropical and temperate regions.

## Critical limitation: observation-day boundary
The public GHCN station inventory does not provide a verified daily precipitation accumulation cutoff for every international station. The comparison therefore matches ISO dates but labels the day boundary as `not-harmonized`. It is not a true same-24-hour validation until national station metadata or official daily products establish the observation cutoff and timezone convention.

## Guardrails
Every output is diagnostic-only. No imputation, station approval, forecast bias correction, engine integration, UI change, main merge or production deployment. All work remains on `asia-eight-country-shared-engine`.
