import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { assessSourceFreshness, auditRealRegionalPublicationReadiness } from "../assets/js/source-freshness-guard.js";

const registry = JSON.parse(fs.readFileSync("config/global/weather-subregions.json", "utf8"));
const evidence = JSON.parse(fs.readFileSync("artifacts/b2-13/real-source-publication-evidence-2026-12-01.json", "utf8"));
const regions = registry.countries.flatMap(country => (country.subregions || []).map(region => region.id));
const latest = evidence.latestRealAudit;
const models = [
  { key: "ec46", id: "ecmwf_ec46", interval: evidence.policy.ec46UpdateIntervalSeconds, grace: evidence.policy.ec46GraceSeconds },
  { key: "seas5", id: "ecmwf_seas5", interval: evidence.policy.seas5UpdateIntervalSeconds, grace: evidence.policy.seas5GraceSeconds }
];
const freshness = Object.fromEntries(models.map(model => {
  const meta = latest.modelMetadata[model.key];
  return [model.id, assessSourceFreshness({
    requestedModel: model.id, expectedModel: model.id,
    modelInitialisedAt: meta.lastRunInitialisationTime, modelModifiedAt: meta.lastRunModificationTime,
    fetchedAt: meta.fetchedAt, updateIntervalSeconds: model.interval,
    graceSeconds: model.grace, now: evidence.policy.auditNow
  })];
}));

test("real evidence scope is 80 regions and 160 model lanes", () => {
  assert.equal(regions.length, 80);
  assert.equal(new Set(regions).size, 80);
  assert.equal(models.length, 2);
});

test("both global model cycles are fresh, without claiming regional provenance", () => {
  for (const model of models) {
    assert.equal(freshness[model.id].status, "fresh");
    assert.equal(freshness[model.id].publishEligible, true);
  }
});

test("80 regions have complete requests, model match and fetch timestamps", () => {
  assert.equal(latest.regionalEvidence.completeRegions, 80);
  assert.equal(latest.regionalEvidence.modelMatchRegions, 80);
  assert.equal(latest.regionalEvidence.validRegionalFetchTimeRegions, 80);
});

test("all 160 lanes remain held because provider response model and issued time are missing", () => {
  const result = auditRealRegionalPublicationReadiness({
    expectedRegionIds: regions,
    models: models.map(model => model.id),
    regionalEvidence: latest.regionalEvidence,
    globalFreshnessByModel: freshness
  });
  assert.equal(result.complete, true);
  assert.equal(result.expectedLaneCount, 160);
  assert.equal(result.regionRequestCoverage.completeRequestLanes, 160);
  assert.equal(result.globalFreshness.freshLanes, 160);
  assert.equal(result.globalFreshness.staleOrUnverifiedLanes, 0);
  assert.equal(result.providerProvenance.missingResponseModelLanes, 160);
  assert.equal(result.providerProvenance.missingIssuedAtLanes, 160);
  assert.equal(result.eligibleLanes, 0);
  assert.equal(result.heldLanes, 160);
  assert.equal(result.aggregateEvidenceOnly, true);
});

test("the audit does not infer individual region-level provenance from aggregate counts", () => {
  const result = auditRealRegionalPublicationReadiness({
    expectedRegionIds: regions,
    models: models.map(model => model.id),
    regionalEvidence: latest.regionalEvidence,
    globalFreshnessByModel: freshness
  });
  assert.equal(result.byModel.ecmwf_ec46.missingProviderResponseModelRegions, 80);
  assert.equal(result.byModel.ecmwf_seas5.missingProviderIssuedAtRegions, 80);
  assert.equal(result.providerProvenance.completeLanes, 0);
});
