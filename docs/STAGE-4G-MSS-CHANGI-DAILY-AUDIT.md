# Stage 4-G — MSS Changi official daily rainfall audit

## Scope
Research-only acquisition of the Meteorological Service Singapore (MSS) Changi monthly daily-weather PDFs for 1991–2020, followed by same-ISO-date comparison with ERA5 and NOAA GHCN-Daily. Development branch only; no forecast ingestion, station approval, bias correction, UI changes, main merge or production deployment.

## Official source and station identity
- MSS historical daily portal: https://www.weather.gov.sg/climate-historical-daily/
- Changi station code used in MSS monthly PDF filenames: `S24`.
- Official station register lists Changi daily rainfall records from January 1981-current.
- Example official monthly records: https://www.weather.gov.sg/files/dailydata/DAILYDATA_S24_202603.pdf
- NOAA GHCN-Daily comparator: `SNM00048698` (SINGAPORE CHANGI INTL), retained as a separate data stream.
- Monthly PDF retrieval uses the MSS portal as HTTP Referer and checks the PDF signature and station name before parsing.

## Method
- Request 360 monthly PDFs (1991-01 through 2020-12).
- Extract the daily rainfall column only; missing markers remain missing, never zero.
- Reject duplicate dates and invalid day numbers.
- Compare MSS Changi, GHCN Changi and ERA5 on common ISO dates.
- Report POD, FAR, CSI, MAE and mean bias at a 1 mm/day wet threshold.
- Preserve a monthly retrieval manifest and raw PDFs as a temporary Actions artifact.

## Important limitations
- MSS daily accumulation cutoff/timezone is not yet documented in the acquired station pages; same-ISO-date pairing remains provisional.
- GHCN is a second feed for the nominal Changi station, not a substitute for MSS source metadata.
- ERA5 is a grid-cell estimate, not station truth.
- Any missing month or failed parse makes the archive partial; partial-period scores must not be treated as a full 1991–2020 result.
- This audit does not approve the station or authorize forecast correction.

## Acceptance gates
1. All 360 monthly files retrieved and parsed, or every missing month explicitly enumerated.
2. Station identity confirmed as Changi for every file.
3. No duplicate daily records; missing values preserved.
4. MSS/GHCN and MSS/ERA5 comparisons use exactly the same overlap dates for paired comparisons.
5. Daily boundary remains explicitly provisional until MSS confirms its accumulation convention.
