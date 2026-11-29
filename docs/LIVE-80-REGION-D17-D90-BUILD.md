# Live 80-Region D17-D90 Build

## Execution
Manual GitHub Actions workflow only. It reads the checked-in 80-region representative-point registry and ERA5 1991-2020 normals, then requests ECMWF seasonal seamless weekly/monthly signals from Open-Meteo for all 80 regional points.

## Processing
- Uses each representative point's IANA timezone and local calendar date.
- Expands the existing ERA5 365-day normals to each region's D17-D90 target dates using the same 31-day circular calendar window as the App's static ERA5 adapter.
- Requests EC46 weekly and SEAS5 monthly data; does not request or use D01-D16 forecast data.
- Runs four regional requests concurrently.
- A region failure is recorded; the final 80-region artifact is written only when all 80 requests succeed.
- Uses the existing regional D17-D90 analysis modules and reports coverage separately for D17-D45 and D46-D90.

## Output and privacy
The result is a workflow artifact retained for three days. It is not committed to a public data path, is not published to the App, and does not alter the production branch.

## Limits
API response coverage is not forecast skill. The output is a regional long-range tendency/climatology estimate, not a deterministic daily weather forecast or calibrated daily rain probability. No station-observation verification, UI changes, or production activation occurs here.
