import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  assessSourceFreshness,
  assessPublicationCandidate
} from "../assets/js/source-freshness-guard.js";

const registry = JSON.parse(fs.readFileSync("config/global/weather-subregions.json", "utf8"));
const evidence = JSON.parse(fs.readFileSync("artifacts/b2-13/real-source-publication-evidence-2026-12-01.json", "utf8"));
const latest = evidence.latestRealAudit;
const regions = registry.countries.flatMap(country =>
  (country.subregions || []).map(region => ({ ...region, countryCode: country.countryCode }))
);
const models = [
  { key: "ec46", id: "ecmwf_ec46", interval: evidence.policy.ec46UpdateIntervalSeconds, grace: evidence.policy.ec46GraceSeconds },
  { key: "seas5", id: "ecmwf_seas5", interval: evidence.policy.seas5UpdateIntervalSeconds, grace: evidence.policy.seas5GraceSeconds }
];

test("latest immutable real-source artifact is identified and complete for all 80 regions", () => {
  assert.equal(latest.artifactId, 15462585092);
  assert.match(latest.artifactSha256, /^[a-f0-9]{64}$/);
  assert.equal(latest.status, "complete");
  assert.equal(latest.statusCounts.complete, 80);
  assert.equal(regions.length, 80);
});

test("all 80 regions requested the correct models and have valid fetch-time evidence", () => {
  assert.equal(latest.regionalEvidence.modelMatchRegions, 80);
  assert.equal(latest.regionalEvidence.validRegionalFetchTimeRegions, 80);
  assert.equal(latest.regionalEvidence.completeRegions, 80);
});

test("latest global metadata endpoint failures cannot fall back to older model-cycle metadata", () => {
  for (const model of models) {
    const meta = latest.modelMetadata[model.key];
    assert.equal(meta.status, "unavailable");
    const result = assessSourceFreshness({
      requestedModel: model.id, expectedModel: model.id,
      modelInitialisedAt: null, modelModifiedAt: null,
      fetchedAt: meta.fetchedAt, updateIntervalSeconds: model.interval,
      graceSeconds: model.grace, now: evidence.policy.auditNow
    });
    assert.equal(result.status, "review-required");
    assert.equal(result.publishEligible, false);
    assert.ok(result.flags.includes("model-initialisation-time-missing-or-invalid"));
    assert.ok(result.flags.includes("model-modification-time-missing-or-invalid"));
  }
});

test("all 80 regions lack responseModel and issuedAt for both model streams", () => {
  const p = latest.regionalEvidence;
  assert.equal(p.missingEc46ResponseModel, 80);
  assert.equal(p.missingEc46IssuedAt, 80);
  assert.equal(p.missingSeas5ResponseModel, 80);
  assert.equal(p.missingSeas5IssuedAt, 80);
});

test("all 160 regional source lanes remain held when latest metadata is unavailable", () => {
  let held = 0;
  for (const region of regions) {
    for (const model of models) {
      const meta = latest.modelMetadata[model.key];
      const source = assessSourceFreshness({
        requestedModel: model.id, expectedModel: model.id,
        modelInitialisedAt: null, modelModifiedAt: null,
        fetchedAt: meta.fetchedAt, updateIntervalSeconds: model.interval,
        graceSeconds: model.grace, now: evidence.policy.auditNow
      });
      const decision = assessPublicationCandidate({
        ...source, status: "review-required", publishEligible: false,
        flags: [...source.flags, "responseModel-not-reported", "issuedAt-not-reported"]
      }, null, { modelInitialisedAt: null, modelModifiedAt: null });
      assert.equal(decision.decision, "hold", region.id + " " + model.key);
      assert.equal(decision.publishEligible, false);
      held += 1;
    }
  }
  assert.equal(held, 160);
});

test("previous availability evidence still records 80 of 80 regions with full horizon coverage", () => {
  assert.equal(evidence.priorCoverageAudit.summary.complete, 80);
  assert.equal(evidence.priorCoverageAudit.summary.weeklyCoverage100, 80);
  assert.equal(evidence.priorCoverageAudit.summary.monthlyCoverage100, 80);
});

test("regional timezone metadata is valid across all eight countries", () => {
  for (const region of regions) {
    const timezone = region.candidateCoordinates?.timezone;
    assert.ok(timezone, region.id);
    assert.doesNotThrow(() => new Intl.DateTimeFormat("en", { timeZone: timezone }));
  }
});
