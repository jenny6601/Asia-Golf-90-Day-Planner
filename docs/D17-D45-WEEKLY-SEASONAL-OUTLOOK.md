# D17-D45 weekly seasonal outlook engine

## Purpose
Build a regional weekly tendency layer from ECMWF EC46 weekly diagnostics and the existing ERA5 1991-2020 daily normals. This is an internal engine module on the Phase 1 branch; it is not wired into the App display.

## Output
For each EC46 weekly period intersecting D17-D45, the module emits:
- period start/end dates and lead-day bounds;
- ERA5 historical wet-day frequency, mean daily rainfall, and mean high/low temperature for the matching calendar dates;
- the weekly EC46 precipitation EFI/anomaly/mean and temperature anomaly when present;
- a qualitative wet/neutral/dry tendency;
- separate historical coverage counts and seasonal signal field counts.

## Guardrails
- No daily forecast values are fabricated from weekly aggregates.
- No daily precipitation probability is generated.
- Missing seasonal or ERA5 values remain null.
- Historical coverage, seasonal signal availability, and forecast skill remain separate concepts.
- The module does not change existing App UI, D01-D16 behavior, production configuration, or activation gates.
- It does not perform observational verification or claim forecast accuracy.

## Validation
Run `npm test` (Node test runner). The dedicated workflow runs only the D17-D45 module tests on this branch.
