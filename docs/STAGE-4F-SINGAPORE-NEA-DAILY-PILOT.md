# Stage 4-F — Singapore NEA official daily rainfall pilot

## Purpose
Test a public, officially licensed national observation dataset as an independent comparison source. This is an acquisition/format pilot only, not a 30-year station validation.

## Source confirmed
NEA dataset `d_03bb2eb67ad645d0188342fa74ad7066`, titled Historical Daily Weather Records, covers January 2009 through November 2017. It includes station, date and daily rainfall total in mm, alongside other daily weather variables. The dataset is openly reusable under the Singapore Open Data Licence. The official MSS historical daily portal updates monthly and separately links a station/parameter/record-period list.

The official station-records PDF lists Changi at 1.3678 N, 103.9826 E with daily rainfall records from January 1981 to current. The data.gov.sg historical dataset itself is much shorter; do not imply it supplies Changi 1981-2020 without checking the actual station rows and coverage.

## Implementation
- Fetch public data.gov.sg dataset pages with the documented datastore search API, using pagination.
- Keep only known MSS station names with coordinates from the official station-records list.
- Preserve station/date identity and rainfall mm.
- Treat 'na'/blank as missing; never turn missing rainfall into zero.
- Reject duplicate station-day rows.
- Pair same ISO dates with ERA5 SG-ISLAND-01 only as a diagnostic; report POD/FAR/CSI/MAE/bias at 1 mm wet-day threshold.
- Explicitly mark daily accumulation boundary as not harmonized.

## Limitations
- Dataset period is only 2009-01 to 2017-11, not the target 1991-2020.
- Data.gov.sg dataset may contain only a subset of stations; actual station inventory and per-station date coverage must be read from the downloaded rows.
- Official station coordinates/periods come from MSS station records and require station-name match.
- The public dataset page does not document the 24-hour accumulation cutoff. No strict day-level verdict until MSS/NEA confirms it.
- This pilot does not replace GHCN or prove ERA5 regional skill.

## Guardrails
No station is approved, no bias correction, no forecast ingestion, no PWA UI change, no main merge and no production deployment. The workflow is manual-dispatch only and runs on `asia-eight-country-shared-engine`.
