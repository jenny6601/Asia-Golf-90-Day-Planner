# Top 3 minimum production integration map

Status: isolated staging analysis only. No merge, production write, or deployment is authorized.

## Verified candidate artifact

- Candidate validation: [Run #46332649396](https://github.com/jenny6601/Asia-Golf-90-Day-Planner/actions/runs/46332649396), successful.
- Artifact: `asia-golf-top3-release-candidate-validated`, ID `15338224256`.
- Artifact SHA-256: `7921e35060b3d75067d330b5b98e1c665024cf1d7c8d3fecc7f8c5b9aaabd19e`.
- The archive was downloaded and independently inspected. Its dataset SHA-256 matches the pinned candidate hash; its registry SHA-256 was also calculated.

## Minimal runtime delta

The current production app already contains all four Top 3 runtime modules. Inspection of the exact app package used by the successful production deployment confirmed that `full-app/assets/js/app.js` supplies the dataset URL `./public/data/asia-80-region-monthly-top3-display-policy.json` to the existing read-only integration facade.

Therefore, the smallest intended runtime change is one data file only:

| Action | Production-relative path |
|---|---|
| Replace data file only | `asia-eight-country/public/data/asia-80-region-monthly-top3-display-policy.json` |

Baseline SHA-256:
`239fa9a6bcb258d18775b9a2fab5e97fae9ccc72d232764bcbe53b6ec6372527`

Candidate SHA-256:
`6ffb0bacc50fcb7b14f9d761c80513efd9ec09a6c30413858398f9e5d2f38da8`

Candidate content: 8 countries, 80 regions, 240 region-month buckets, 534 actual recommendations, covering 2026-12 through 2027-02.

## Explicitly unchanged

Do not replace or modify the existing HTML, CSS, application JavaScript, Top 3 runtime modules, or deployment workflow. In particular, retain the existing app selection flow and display behavior.

The companion `weather-subregions.json` is retained in the candidate artifact for provenance and validation. It is not approved as a production registry replacement; the existing application registry remains authoritative unless a separate contract test explicitly approves a registry migration.

## Pre-publication checks still required

1. Confirm the live GitHub Pages release baseline has not changed since the verified baseline.
2. Confirm the repository's `production` Environment has actual required reviewers/protection rules configured; a workflow reference alone is not proof.
3. Build a one-file-only publication payload from the exact successful candidate artifact.
4. Verify candidate data SHA-256 and the 80/240/534 content counts immediately before publication.
5. Obtain explicit human approval, publish the data file only, and verify the live file SHA-256 and UI smoke test after deployment.

## Current state

This is an integration map, not a deployment workflow. `main`, the existing Pages deployment workflow, and the formal UI remain unchanged. Merge and deployment authorization remain false.
