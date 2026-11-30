# 90-day verification workflow isolation proposal

Status: **proposal only — not active, not merged, not deployed**.

## Finding

`.github/workflows/90day-validation-schedule.yml` on `main` currently checks out
`asia-eight-country-shared-engine`, writes a validation JSON back to that branch,
then invokes `actions/deploy-pages@v4`. That workflow shares the repository's
GitHub Pages deployment target with the production deployment workflow.

This makes a verification run capable of replacing the Pages site with the
preview-engine checkout. The scheduled run on 2026-11-30 completed successfully,
but its report had zero matched short-range observations, zero matured ranking
pairs, 0/27 daily maturity groups ready, 0/3 trip-window models ready, and
ERA5 HTTP 504 errors. A successful workflow execution is therefore not a
successful forecast-accuracy validation.

## Required design

1. Verification is read-only with respect to repository branches.
2. It may check out the preview engine as its code/data input, but must not
   commit or push generated data back to that branch.
3. It uploads the JSON and Markdown reports as a workflow artifact.
4. It does **not** request `pages: write` or `id-token: write`.
5. It does **not** run `configure-pages`, `upload-pages-artifact`, or
   `deploy-pages`.
6. The report is uploaded before a maturity gate runs, so insufficient-data
   reports remain available for diagnosis.
7. The job fails closed when evidence is insufficient. A green validation
   result must never be inferred merely because the script handled an HTTP 504
   and wrote a report.

## Proposed replacement workflow

When approved, replace the active `.github/workflows/90day-validation-schedule.yml`
with the following. This is deliberately stored as documentation here and is
not an active workflow.

```yaml
name: Scheduled 90-day forecast verification (artifact only)

on:
  workflow_dispatch:
  schedule:
    - cron: "0 20 * * *"

permissions:
  contents: read

concurrency:
  group: scheduled-90day-validation
  cancel-in-progress: false

jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout verification engine and archived inputs
        uses: actions/checkout@v4
        with:
          ref: asia-eight-country-shared-engine

      - uses: actions/setup-node@v4
        with:
          node-version: "20"

      - name: Run unit tests
        run: npm test

      - name: Generate verification report
        run: node scripts/run-trip-date-forecast-backtest.mjs

      - name: Preserve report even when evidence is insufficient
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: 90day-verification-report
          path: |
            artifacts/trip-date-backtest/backtest.json
            artifacts/trip-date-backtest/backtest.md
          if-no-files-found: error
          retention-days: 30

      - name: Enforce empirical evidence maturity
        if: success()
        run: |
          node --input-type=module <<'NODE'
          import fs from 'node:fs';
          const p = JSON.parse(fs.readFileSync('artifacts/trip-date-backtest/backtest.json', 'utf8'));
          const checks = {
            shortForecastSamples: (p.overall?.overall?.probabilitySampleCount ?? 0) >= 90,
            dailyMaturity: (p.verificationMaturity?.daily?.readyGroups ?? 0) ===
              (p.verificationMaturity?.daily?.requiredGroups ?? -1),
            tripWindowMaturity: (p.verificationMaturity?.tripWindows?.readyModels ?? 0) ===
              (p.verificationMaturity?.tripWindows?.requiredModels ?? -1),
            seasonalCalibrationUnlocked: p.calibrationGate?.status !== 'locked-awaiting-observations'
          };
          await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,
            '## 90-day evidence gate\\n\\n' +
            Object.entries(checks).map(([k,v]) => '- ' + k + ': ' + (v ? 'PASS' : 'NOT READY')).join('\\n') +
            '\\n\\nReport status: ' + (p.validationStatus ?? 'missing') + '\\n');
          const failed = Object.entries(checks).filter(([,v]) => !v).map(([k]) => k);
          if (failed.length) {
            console.error('Evidence is insufficient; this run is not a forecast validation pass:', failed.join(', '));
            process.exit(1);
          }
          NODE
```

## Acceptance checks before activation

- Confirm the active production workflow remains the only workflow using
  `actions/deploy-pages@v4` for the production Pages site.
- Confirm the scheduled verification workflow has no Pages deployment steps,
  no branch push, and no write permissions.
- Run it manually on a test branch and verify the report artifact is present
  even when the maturity gate fails.
- Confirm an HTTP 504 or zero-sample report cannot produce a green validation
  result.
- Re-fetch the current production Pages artifact and establish a new baseline
  before any future one-file production rehearsal. The earlier baseline
  predates the 2026-11-30 scheduled deployment and is stale for current Pages.

## Scope protection

This proposal does not change `main`, the active scheduled workflow, the
production UI, the production data, or GitHub Pages. Activation requires
explicit approval and a separately reviewed change to the active workflow.
