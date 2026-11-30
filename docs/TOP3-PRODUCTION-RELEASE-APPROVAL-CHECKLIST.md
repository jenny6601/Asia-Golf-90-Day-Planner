# Top 3 production release approval checklist

Status: preparation only. This document does not authorize a merge, production write, or deployment.

## Verified technical package

- Repository: `jenny6601/Asia-Golf-90-Day-Planner`
- Candidate branch: `release/top3-deploy-guard-candidate`
- Candidate branch head at checklist creation: `ea40c9032b6fc7dd72b376486277564322907a0c`
- Candidate release: `asia-top3-2026-11-30-r2`
- Source candidate validation run: [#46333051203](https://github.com/jenny6601/Asia-Golf-90-Day-Planner/actions/runs/46333051203)
- Release preflight run: [#46334181974](https://github.com/jenny6601/Asia-Golf-90-Day-Planner/actions/runs/46334181974)
- Single-file rehearsal run: [#46334182000](https://github.com/jenny6601/Asia-Golf-90-Day-Planner/actions/runs/46334182000)
- Single-file rehearsal artifact: `asia-golf-top3-single-file-release-rehearsal`, artifact ID `15338708516`
- Candidate dataset SHA-256: `6ffb0bacc50fcb7b14f9d761c80513efd9ec09a6c30413858398f9e5d2f38da8`
- Verified production baseline SHA-256: `239fa9a6bcb258d18775b9a2fab5e97fae9ccc72d232764bcbe53b6ec6372527`
- Candidate scope: 8 countries / 80 regions / 240 region-month buckets / 534 actual recommendations.
- Safety audit: passed; 1,602 recommended days checked; zero missing safety evidence, freezing violations, or snow violations.

## Exact production change proposed

Replace exactly one file:

`asia-eight-country/public/data/asia-80-region-monthly-top3-display-policy.json`

Do not replace `weather-subregions.json`. Do not change HTML, CSS, application JavaScript, runtime modules, UI, or the existing deployment workflow.

## Manual GitHub controls required before any publication

These settings could not be independently verified through the available repository connection. A workflow using an Environment is not proof that the Environment is protected.

1. Open repository **Settings → Environments → production**.
2. Confirm the `production` Environment exists.
3. Enable **Required reviewers** and select an authorized reviewer other than the person initiating the deployment where practical.
4. Enable **Prevent self-review** if available.
5. Restrict deployment branches/tags to the intended release branch or approved release tag; do not allow arbitrary branches.
6. Save the Environment protection rules and verify they are active.
7. Separately open **Settings → Branches** and protect `main` with appropriate pull-request/status-check requirements. The public branch metadata read during preparation reported `main` as unprotected; repository administrators must confirm and correct this if still accurate.

## Mandatory release-time gates

- [ ] Re-read current `main` SHA and production deploy workflow; stop if either differs from the approved baseline.
- [ ] Fetch the live GitHub Pages data file with cache bypass and verify its SHA-256 still equals the approved baseline.
- [ ] Re-run candidate checksum, manifest, safety-audit, and 80/240/534 count checks.
- [ ] Confirm the publication payload contains exactly the one approved JSON file.
- [ ] Obtain explicit user approval for this specific release.
- [ ] Publish only through the approved GitHub Pages process with the `production` Environment gate.
- [ ] After publication, fetch the live file again and verify its SHA-256 equals the candidate hash.
- [ ] Run a read-only UI smoke test for region/month selection and Top 3 display; verify no UI/runtime files changed.

## Stop conditions

Stop without publishing if the live baseline changed, any hash/count/audit differs, any required evidence is missing, the Environment is not protected, the approval is absent, or the payload contains any additional file.

## Authorization state

- Merge to `main`: NOT AUTHORIZED
- Production data write: NOT AUTHORIZED
- GitHub Pages deployment: NOT AUTHORIZED
- UI/runtime changes: NOT AUTHORIZED

This checklist is a release-control record only. It performs no production action.


## Final read-only freeze audit — 2026-11-30

- Workflow: [Final release freeze audit run #46335418234](https://github.com/jenny6601/Asia-Golf-90-Day-Planner/actions/runs/46335418234) — success.
- Artifact: `asia-golf-top3-final-release-freeze-audit`, ID `15339123877`, SHA-256 `cb9197f4afa8c6527e509853d19d1f8aed656d69bc899810c09d6c5178890d53`.
- Candidate branch head at audit: `9b08ab0dce1805fa10e83abe5dd35ab961b34d1f`.
- Verified production `main` SHA: `1f0192ef4579a8c3ab2e06eeca7466ea843c7aea`.
- Verified production deploy workflow blob SHA: `91b82dba20485ac71ec72d80ab2ac2a21b70ac33`.
- Live Pages data matched the approved production baseline SHA-256 and 80/240/720 counts.
- Candidate artifact provenance, checksum, 8/80/240/534 scope, safety audit, one-file payload, and read-only/no-deploy guard all passed.
- The resulting artifact contains the single approved JSON payload plus a release-freeze manifest. It was uploaded for manual review only; no production write or deployment occurred.

The `main` branch remains reported as unprotected by GitHub branch metadata. The `production` Environment's required-reviewer configuration remains unverified. These governance controls are still release blockers even though the technical freeze audit passed.
