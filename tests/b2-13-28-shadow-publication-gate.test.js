import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { assessRegionalLaneShadowPublication, auditRegionalShadowPublicationBatch } from "../assets/js/regional-shadow-publication.js";

const registry = JSON.parse(fs.readFileSync("config/global/weather-subregions.json", "utf8"));
const regions = registry.countries.flatMap(country => country.subregions);
const models = ["ecmwf_ec46", "ecmwf_seas5"];
const now = "2026-12-01T12:00:00.000Z";
const makeContract = (regionId, model, overrides = {}) => {
  const initialised = model === "ecmwf_ec46" ? "2026-12-01T00:00:00.000Z" : "2026-11-01T00:00:00.000Z";
  const modified = model === "ecmwf_ec46" ? "2026-12-01T06:00:00.000Z" : "2026-11-28T00:00:00.000Z";
  return {
    schemaVersion: 1, regionId, requestedModel: model,
    contractStatus: "request-and-model-cycle-verified", flags: [],
    request: {
      modelParameter: model, startedAt: "2026-12-01T11:59:00.000Z",
      fetchedAt: "2026-12-01T11:59:10.000Z", httpStatus: 200
    },
    response: { payloadSchemaValid: true },
    globalModelEvidence: {
      model, metadataFetchedAt: "2026-12-01T11:58:00.000Z",
      modelInitialisedAt: initialised, modelModifiedAt: modified,
      freshness: { status: "fresh", publishEligible: true }
    },
    publicationEligible: false,
    ...overrides
  };
};
const recordFor = contract => ({
  modelInitialisedAt: contract.globalModelEvidence.modelInitialisedAt,
  modelModifiedAt: contract.globalModelEvidence.modelModifiedAt
});

test("B2.13.28 inventory remains exactly 80 regions and 160 independent model lanes", () => {
  assert.equal(registry.countries.length, 8);
  assert.equal(regions.length, 80);
  assert.equal(new Set(regions.map(row => row.id)).size, 80);
  assert.equal(regions.length * models.length, 160);
});

test("EC46 and SEAS5 valid contracts are shadow-eligible independently", () => {
  for (const model of models) {
    const result = assessRegionalLaneShadowPublication({
      regionId: "JP-TEST", expectedModel: model,
      contractAudit: makeContract("JP-TEST", model)
    });
    assert.equal(result.shadowEligible, true);
    assert.equal(result.decision, "shadow-eligible");
    assert.equal(result.publicationEnabled, false);
  }
});

test("wrong model echo in request or metadata holds only the affected lane", () => {
  const good = makeContract("JP-TEST", "ecmwf_seas5");
  const bad = makeContract("JP-TEST", "ecmwf_ec46", {
    request: { ...makeContract("JP-TEST", "ecmwf_ec46").request, modelParameter: "ecmwf_seas5" }
  });
  const batch = auditRegionalShadowPublicationBatch({
    lanes: [
      { regionId: "JP-TEST", model: "ecmwf_ec46", contractAudit: bad },
      { regionId: "JP-TEST", model: "ecmwf_seas5", contractAudit: good }
    ]
  });
  assert.equal(batch.results[0].shadowEligible, false);
  assert.equal(batch.results[1].shadowEligible, true);
});

test("stale metadata holds only the lane with stale evidence", () => {
  const stale = makeContract("JP-TEST", "ecmwf_ec46", {
    globalModelEvidence: {
      ...makeContract("JP-TEST", "ecmwf_ec46").globalModelEvidence,
      freshness: { status: "stale", publishEligible: false }
    }
  });
  const result = assessRegionalLaneShadowPublication({
    regionId: "JP-TEST", expectedModel: "ecmwf_ec46", contractAudit: stale
  });
  assert.equal(result.shadowEligible, false);
  assert.ok(result.flags.includes("global-model-cycle-not-fresh"));
});

test("older incoming model cycle cannot overwrite a newer current lane", () => {
  const incoming = makeContract("JP-TEST", "ecmwf_ec46");
  const current = {
    modelInitialisedAt: "2026-12-01T06:00:00.000Z",
    modelModifiedAt: "2026-12-01T10:00:00.000Z"
  };
  const result = assessRegionalLaneShadowPublication({
    regionId: "JP-TEST", expectedModel: "ecmwf_ec46",
    contractAudit: incoming, currentRecord: current
  });
  assert.equal(result.shadowEligible, false);
  assert.equal(result.retainCurrent, true);
  assert.equal(result.reason, "older-modification-same-cycle");
});

test("equal model version replay is idempotent and retains current", () => {
  const contract = makeContract("JP-TEST", "ecmwf_ec46");
  const result = assessRegionalLaneShadowPublication({
    regionId: "JP-TEST", expectedModel: "ecmwf_ec46",
    contractAudit: contract, currentRecord: recordFor(contract)
  });
  assert.equal(result.shadowEligible, true);
  assert.equal(result.idempotent, true);
  assert.equal(result.decision, "retain-current");
});

test("one failed lane does not block its successful paired model", () => {
  const failed = makeContract("JP-TEST", "ecmwf_ec46", {
    contractStatus: "review-required", flags: ["regional-request-not-successful"]
  });
  const success = makeContract("JP-TEST", "ecmwf_seas5");
  const result = auditRegionalShadowPublicationBatch({
    lanes: [
      { regionId: "JP-TEST", model: "ecmwf_ec46", contractAudit: failed },
      { regionId: "JP-TEST", model: "ecmwf_seas5", contractAudit: success }
    ]
  });
  assert.equal(result.results[0].shadowEligible, false);
  assert.equal(result.results[1].shadowEligible, true);
});

test("all 160 synthetic region/model lanes pass shadow evaluation", () => {
  const lanes = regions.flatMap(region => models.map(model => ({
    regionId: region.id, model, contractAudit: makeContract(region.id, model)
  })));
  const result = auditRegionalShadowPublicationBatch({ lanes });
  assert.equal(result.expectedLaneCount, 160);
  assert.equal(result.shadowEligibleLanes, 160);
  assert.equal(result.newShadowEligibleLanes, 160);
  assert.equal(result.heldLanes, 0);
  assert.equal(result.publicationEnabled, false);
});

test("audit is read-only and preserves supplied lane and current snapshots", () => {
  const contract = makeContract("JP-TEST", "ecmwf_ec46");
  const lanes = [{ regionId: "JP-TEST", model: "ecmwf_ec46", contractAudit: contract }];
  const current = { "JP-TEST::ecmwf_ec46": { modelInitialisedAt: "2026-11-30T00:00:00.000Z", modelModifiedAt: "2026-11-30T02:00:00.000Z" } };
  const beforeLanes = structuredClone(lanes);
  const beforeCurrent = structuredClone(current);
  auditRegionalShadowPublicationBatch({ lanes, currentRecords: current });
  assert.deepEqual(lanes, beforeLanes);
  assert.deepEqual(current, beforeCurrent);
});
