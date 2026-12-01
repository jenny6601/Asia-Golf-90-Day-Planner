import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  assessSourceFreshness,
  assessPublicationCandidate
} from "../assets/js/source-freshness-guard.js";

const registry = JSON.parse(fs.readFileSync("config/global/weather-subregions.json", "utf8"));
const evidence = JSON.parse(fs.readFileSync("artifacts/b2-13/real-source-publication-evidence-2026-12-01.json", "utf8"));
const regions = registry.countries.flatMap(country =>
  (country.subregions || []).map(region => ({ ...region, countryCode: country.countryCode }))
);
const models = [
  { key: "ec46", id: "ecmwf_ec46", grace: evidence.policy.ec46GraceSeconds },
  { key: "seas5", id: "ecmwf_seas5", grace: evidence.policy.seas5GraceSeconds }
];

test("real evidence snapshot points to the immutable source audit artifacts", () => {
  assert.equal(evidence.availabilityAudit.artifactId, 15457677168);
  assert.equal(evidence.provenanceAudit.artifactId, 15458489710);
  assert.match(evidence.availabilityAudit.artifactSha256, /^[a-f0-9]{64}$/);
  assert.match(evidence.provenanceAudit.artifactSha256, /^[a-f0-9]{64}$/);
});

test("real source audit covers all 80 regions and both forecast horizons", () => {
  assert.equal(regions.length, 80);
  assert.equal(evidence.availabilityAudit.summary.complete, 80);
  assert.equal(evidence.availabilityAudit.summary.weeklyCoverage100, 80);
  assert.equal(evidence.availabilityAudit.summary.monthlyCoverage100, 80);
  assert.equal(evidence.availabilityAudit.summary.regionsWithAvailabilityFlags, 0);
});

test("global EC46 and SEAS5 cycles pass their own real metadata freshness windows", () => {
  for (const model of models) {
    const meta = evidence.provenanceAudit.modelMetadata[model.key];
    const result = assessSourceFreshness({
      requestedModel: model.id,
      expectedModel: model.id,
      modelInitialisedAt: meta.lastRunInitialisationTime,
      modelModifiedAt: meta.lastRunModificationTime,
      fetchedAt: meta.fetchedAt,
      updateIntervalSeconds: meta.updateIntervalSeconds,
      graceSeconds: model.grace,
      now: evidence.policy.auditNow
    });
    assert.equal(result.status, "fresh", model.key);
    assert.equal(result.publishEligible, true, model.key);
  }
});

test("per-region responseModel and issuedAt remain explicitly missing for every region", () => {
  assert.equal(evidence.provenanceAudit.summary.withMissingProviderProvenance, 80);
  assert.equal(evidence.provenanceAudit.missingByModelAndField.ec46ResponseModel, 80);
  assert.equal(evidence.provenanceAudit.missingByModelAndField.ec46IssuedAt, 80);
  assert.equal(evidence.provenanceAudit.missingByModelAndField.seas5ResponseModel, 80);
  assert.equal(evidence.provenanceAudit.missingByModelAndField.seas5IssuedAt, 80);
  assert.equal(evidence.provenanceAudit.provenanceFlagCount, 320);
});

test("all 160 regional source lanes fail closed despite fresh global model cycles", () => {
  let held = 0;
  for (const region of regions) {
    for (const model of models) {
      const meta = evidence.provenanceAudit.modelMetadata[model.key];
      const fresh = assessSourceFreshness({
        requestedModel: model.id, expectedModel: model.id,
        modelInitialisedAt: meta.lastRunInitialisationTime,
        modelModifiedAt: meta.lastRunModificationTime,
        fetchedAt: meta.fetchedAt,
        updateIntervalSeconds: meta.updateIntervalSeconds,
        graceSeconds: model.grace,
        now: evidence.policy.auditNow
      });
      const regionalEvidence = {
        ...fresh, status: "review-required", publishEligible: false,
        flags: [...fresh.flags, "responseModel-not-reported", "issuedAt-not-reported"]
      };
      const decision = assessPublicationCandidate(regionalEvidence, null, {
        modelInitialisedAt: meta.lastRunInitialisationTime,
        modelModifiedAt: meta.lastRunModificationTime
      });
      assert.equal(decision.decision, "hold", region.id + " " + model.key);
      assert.equal(decision.publishEligible, false);
      held += 1;
    }
  }
  assert.equal(held, 160);
});

test("regional timezone metadata is valid across all eight countries", () => {
  for (const region of regions) {
    const timezone = region.candidateCoordinates?.timezone;
    assert.ok(timezone, region.id);
    assert.doesNotThrow(() => new Intl.DateTimeFormat("en", { timeZone: timezone }));
  }
});
