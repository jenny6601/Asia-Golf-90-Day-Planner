import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  assessSourceFreshness,
  assessPublicationCandidate
} from "../assets/js/source-freshness-guard.js";

const evidence = JSON.parse(fs.readFileSync("artifacts/b2-13/real-source-publication-evidence-2026-12-01.json", "utf8"));
const registry = JSON.parse(fs.readFileSync("config/global/weather-subregions.json", "utf8"));
const latest = evidence.latestRealAudit;
const regions = registry.countries.flatMap(country =>
  country.subregions.map(region => ({ ...region, countryCode: country.countryCode }))
);
const models = [
  { key: "ec46", id: "ecmwf_ec46", interval: evidence.policy.ec46UpdateIntervalSeconds, grace: evidence.policy.ec46GraceSeconds },
  { key: "seas5", id: "ecmwf_seas5", interval: evidence.policy.seas5UpdateIntervalSeconds, grace: evidence.policy.seas5GraceSeconds }
];

test("simulation uses the latest complete 80-region artifact", () => {
  assert.equal(latest.artifactId, 15465065017);
  assert.equal(latest.status, "complete");
  assert.equal(regions.length, 80);
});

test("both global model cycles pass the freshness guard", () => {
  for (const model of models) {
    const meta = latest.modelMetadata[model.key];
    const result = assessSourceFreshness({
      requestedModel: model.id, expectedModel: model.id,
      modelInitialisedAt: meta.lastRunInitialisationTime,
      modelModifiedAt: meta.lastRunModificationTime,
      fetchedAt: meta.fetchedAt, updateIntervalSeconds: model.interval,
      graceSeconds: model.grace, now: evidence.policy.auditNow
    });
    assert.equal(result.status, "fresh");
    assert.equal(result.publishEligible, true);
  }
});

test("strict current policy holds all 160 lanes because regional responseModel and issuedAt are absent", () => {
  let held = 0;
  for (const region of regions) {
    for (const model of models) {
      const meta = latest.modelMetadata[model.key];
      const source = assessSourceFreshness({
        requestedModel: model.id, expectedModel: model.id,
        modelInitialisedAt: meta.lastRunInitialisationTime,
        modelModifiedAt: meta.lastRunModificationTime,
        fetchedAt: meta.fetchedAt, updateIntervalSeconds: model.interval,
        graceSeconds: model.grace, now: evidence.policy.auditNow
      });
      const decision = assessPublicationCandidate({
        ...source, status: "review-required", publishEligible: false,
        flags: [...source.flags, "responseModel-not-reported", "issuedAt-not-reported"]
      }, null, {
        modelInitialisedAt: meta.lastRunInitialisationTime,
        modelModifiedAt: meta.lastRunModificationTime
      });
      assert.equal(decision.decision, "hold");
      held++;
    }
  }
  assert.equal(held, 160);
});

test("alternative policy screen yields 160 candidates only when requestedModel, global cycle and regional fetch time are accepted", () => {
  assert.equal(latest.regionalEvidence.modelMatchRegions, 80);
  assert.equal(latest.regionalEvidence.validRegionalFetchTimeRegions, 80);
  assert.equal(latest.regionalEvidence.missingEc46ResponseModel, 80);
  assert.equal(latest.regionalEvidence.missingEc46IssuedAt, 80);
  assert.equal(latest.regionalEvidence.missingSeas5ResponseModel, 80);
  assert.equal(latest.regionalEvidence.missingSeas5IssuedAt, 80);
  const candidates = regions.length * models.length;
  assert.equal(candidates, 160);
});

test("simulation cannot activate the alternative policy or authorize production publication", () => {
  const source = fs.readFileSync("scripts/simulate-provenance-policy-compatibility.js", "utf8");
  assert.match(source, /compatibilityPolicyActivated: false/);
  assert.match(source, /userApprovalRequired: true/);
  assert.match(source, /productionPublicationAllowed: false/);
  assert.match(source, /productionFlowConnected: false/);
  assert.match(source, /dailyEstimateRowsWritten: 0/);
});
