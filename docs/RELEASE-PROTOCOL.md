# Top 3 production release protocol

Status: candidate governance specification only. This document does not authorize a merge or deployment.

## Scope and invariants

- Production remains GitHub Pages on the repository's `main` branch.
- The current production UI and runtime behavior must remain unchanged.
- The release payload is data-only: the approved monthly Top 3 dataset, the matching 8-country/80-region registry, and a release manifest.
- A release candidate must retain its actual recommendation count. The current candidate contains 8 countries, 80 regions, 240 region-month buckets, and 534 recommendations.
- Safety acceptance is mandatory: no missing safety evidence, no daily minimum temperature at or below 0°C in any country, and no snowfall veto violation in Japan or Korea. Snowfall data is not required for the other six countries.
- No ERA5-Land hourly or SEAS5 hindcast dependency is introduced by this release process.

## Release identity

Every published package must include `release-manifest.json` at the deployed site root. The manifest is the authoritative record for all releases after the first approved publication.

Required fields:
- schema version
- monotonically increasing integer release sequence
- immutable release ID
- source commit and candidate workflow run ID
- dataset path, SHA-256, and Git blob SHA
- country, region, region-month bucket, month, and actual recommendation counts
- safety audit run ID and pass/fail counts
- previous release sequence and ID

Never reuse a release sequence. A release with the same sequence and different dataset SHA-256 is rejected. A lower sequence is rejected.

## First-release bootstrap gate

The currently deployed site predates the release-manifest convention. Its baseline SHA-256 has now been measured from the exact artifact consumed by the latest verified successful production Pages deployment (run `46320485706`, source artifact `15317513862`). The deployment workflow copies that artifact's `full-app` contents unchanged into the published `asia-eight-country` directory. The measured dataset is 3,089,052 bytes, with Git blob SHA `7f8d1299d772169abaccc4d8656217d385c5d387` and SHA-256 `239fa9a6bcb258d18775b9a2fab5e97fae9ccc72d232764bcbe53b6ec6372527`; counts are 80 regions, 240 region-month buckets, and 720 recommendations.

The first-release bootstrap baseline is therefore pinned in `production-baseline.json` with deployment run, source artifact ID, artifact digest, path, and measured file hashes. Before publication, a future workflow must still confirm that no newer production deployment has superseded this verified baseline. If a newer deployment exists or the live baseline differs, stop and re-baseline; never infer or substitute a hash.

After the first approved publication, the live `release-manifest.json` becomes authoritative; the checked-in bootstrap record is retained for audit history only.

## Required publication sequence

1. Validate the immutable candidate artifact from an exact successful candidate workflow run.
2. Verify source commit, dataset SHA-256, registry identity, counts, month coverage, and safety-audit provenance.
3. Fetch the live production release manifest immediately before publication. For the first release only, use the fully verified bootstrap baseline.
4. Apply the monotonic version gate. Reject rollback, same-version content mutation, unknown/missing baseline, and mismatched artifacts.
5. Require a separate human approval through the repository's protected GitHub Environment (recommended name: `production`). Environment reviewers and protection rules must be configured in repository settings; a workflow reference alone does not prove that approval is configured.
6. Serialize publication and repeat the live baseline check immediately before writing files.
7. Publish only the approved data assets and `release-manifest.json`; do not replace HTML, CSS, JavaScript, or other UI assets.
8. Verify the live files' SHA-256 and manifest after GitHub Pages finishes deploying.
9. Record the deployment run, commit, artifact identity, and post-deployment checks.

## Stop conditions

Any of the following is a hard stop:
- missing or unreadable live baseline
- missing bootstrap SHA-256 before the first release
- source workflow not completed successfully or wrong branch/workflow
- artifact expired, ambiguous, or not tied to the exact run
- checksum, blob SHA, count, month, registry, or audit mismatch
- safety audit not passed or any prohibited safety violation
- release sequence rollback or same-sequence hash mutation
- production Environment approval not demonstrably configured
- any proposed change to production UI/runtime assets
- concurrent deployment or live baseline changed after preflight

## Current state

The current candidate is release sequence 2 (`asia-top3-2026-11-30-r2`), with dataset SHA-256 `6ffb0bacc50fcb7b14f9d761c80513efd9ec09a6c30413858398f9e5d2f38da8`, 8 countries, 80 regions, 240 region-month buckets, and 534 recommendations.

The sequence-1 bootstrap SHA-256 is now pinned to the exact artifact consumed by the latest verified successful production deployment. This removes the missing-hash blocker, but does not itself authorize publication. A future publish workflow must re-check the live deployment baseline, require configured human approval, and publish data assets only. No production deployment workflow is enabled by this specification.
