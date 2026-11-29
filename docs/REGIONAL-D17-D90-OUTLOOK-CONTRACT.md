# Unified regional D17-D90 outlook contract

## Scope
The Phase 1 long-range engine now has three independent modules:
- D17-D45: EC46 weekly seasonal signal plus ERA5 same-calendar climatology.
- D46-D90: SEAS5 monthly seasonal signal plus ERA5 same-calendar climatology.
- Regional contract: combines the weekly and monthly summaries into one chronological regional output.

## Contract
Each period retains its own horizon, period type, model family, seasonal fields, ERA5 context, and coverage. The combined result reports unique represented calendar days, missing days and overlapping days. It does not interpolate missing periods or create daily forecasts from weekly/monthly aggregates.

## Boundaries
- D01-D16 is unchanged.
- VC and Foreca remain short-range-only and are not used here.
- No observation verification is required in this phase.
- No UI, interaction, production configuration, or production branch changes.
- Coverage and inter-provider/model agreement are not forecast skill.

## Tests
`node --test tests/weekly-seasonal-outlook.test.js tests/monthly-seasonal-outlook.test.js tests/regional-long-range-outlook.test.js`
