import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const plan = JSON.parse(fs.readFileSync(
  new URL("../release/production-top3-integration/minimal-integration-plan.json", import.meta.url),
  "utf8"
));

test("minimal Top 3 release remains staging-only", () => {
  assert.equal(plan.status, "staging-only-not-merged-not-deployed");
  assert.equal(plan.gates.publishAuthorized, false);
  assert.equal(plan.gates.mergeAuthorized, false);
  assert.equal(plan.gates.deployAuthorized, false);
});

test("runtime integration changes exactly one data file", () => {
  assert.equal(plan.integrationDelta.length, 2);
  assert.equal(plan.integrationDelta[0].action, "replace-data-file-only");
  assert.equal(
    plan.integrationDelta[0].path,
    "asia-eight-country/public/data/asia-80-region-monthly-top3-display-policy.json"
  );
  assert.equal(plan.integrationDelta[1].action, "retain-unchanged");
  assert.ok(plan.runtime.codeChangesRequired === false);
  assert.ok(plan.runtime.uiChangesRequired === false);
});

test("candidate payload identity and recommendation counts are pinned", () => {
  assert.equal(plan.candidate.validationRunId, 46332649396);
  assert.equal(plan.candidate.artifactId, 15338224256);
  assert.equal(plan.payload.dataset.sha256, "6ffb0bacc50fcb7b14f9d761c80513efd9ec09a6c30413858398f9e5d2f38da8");
  assert.equal(plan.payload.dataset.countries, 8);
  assert.equal(plan.payload.dataset.regions, 80);
  assert.equal(plan.payload.dataset.monthlyBuckets, 240);
  assert.equal(plan.payload.dataset.recommendations, 534);
});

test("registry remains a validation companion, not a production overwrite", () => {
  assert.match(plan.payload.registry.role, /not approved to replace the production App registry/);
  assert.equal(plan.gates.productionDeployWorkflowMustRemainUnchanged, true);
  assert.equal(plan.gates.liveBaselineMustBeRecheckedBeforePublish, true);
  assert.equal(plan.gates.humanApprovalRequired, true);
});
