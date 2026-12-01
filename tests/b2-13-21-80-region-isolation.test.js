import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  assessSourceFreshness,
  assessRegionalLanePublication
} from "../assets/js/source-freshness-guard.js";

const registry = JSON.parse(fs.readFileSync("config/global/weather-subregions.json", "utf8"));
const evidence = JSON.parse(fs.readFileSync("artifacts/b2-13/real-source-publication-evidence-2026-12-01.json", "utf8"));
const regions = registry.countries.flatMap(country => country.subregions.map(region => ({ ...region, countryCode: country.countryCode })));
const models = [
  { key: "ec46", id: "ecmwf_ec46", interval: evidence.policy.ec46UpdateIntervalSeconds, grace: evidence.policy.ec46GraceSeconds },
  { key: "seas5", id: "ecmwf_seas5", interval: evidence.policy.seas5UpdateIntervalSeconds, grace: evidence.policy.seas5GraceSeconds }
];
const auditNow = "2026-12-01T07:56:00.000Z";
const regionalFetchedAt = "2026-12-01T07:50:00.000Z";
const freshness = model => {
  const meta = evidence.latestRealAudit.modelMetadata[model.key];
  return assessSourceFreshness({
    requestedModel: model.id, expectedModel: model.id,
    modelInitialisedAt: meta.lastRunInitialisationTime,
    modelModifiedAt: meta.lastRunModificationTime,
    fetchedAt: meta.fetchedAt, updateIntervalSeconds: model.interval,
    graceSeconds: model.grace, now: auditNow
  });
};
const incomingFor = model => {
  const meta = evidence.latestRealAudit.modelMetadata[model.key];
  return { modelInitialisedAt: meta.lastRunInitialisationTime, modelModifiedAt: meta.lastRunModificationTime };
};
const candidate = (region, model, overrides = {}) => assessRegionalLanePublication({
  regionId: region.id, requestedModel: model.id, expectedModel: model.id,
  regionalRequestStatus: "success", regionalFetchedAt,
  providerResponseModel: model.id,
  providerIssuedAt: evidence.latestRealAudit.modelMetadata[model.key].lastRunModificationTime,
  sourceFreshness: freshness(model), incomingRecord: incomingFor(model),
  ...overrides
});

test("B2.13.21 covers exactly 80 regions and 160 independent source lanes", () => {
  assert.equal(registry.countries.length, 8);
  assert.equal(regions.length, 80);
  assert.equal(new Set(regions.map(region => region.id)).size, 80);
  assert.equal(models.length, 2);
  assert.equal(regions.length * models.length, 160);
});

test("all 160 lanes can pass when each lane has its own valid regional provenance", () => {
  let eligible = 0;
  for (const region of regions) {
    for (const model of models) {
      const result = candidate(region, model);
      assert.equal(result.decision, "publish", region.id + " " + model.key);
      assert.equal(result.publishEligible, true);
      eligible++;
    }
  }
  assert.equal(eligible, 160);
});

test("one failed regional EC46 request is isolated and does not block the other 159 lanes", () => {
  const failedRegion = regions[17];
  let eligible = 0;
  let held = 0;
  for (const region of regions) {
    for (const model of models) {
      const isFailedLane = region.id === failedRegion.id && model.key === "ec46";
      const result = candidate(region, model, isFailedLane ? {
        regionalRequestStatus: "failed",
        regionalFetchedAt: null,
        providerResponseModel: null,
        providerIssuedAt: null
      } : {});
      if (isFailedLane) {
        assert.equal(result.decision, "hold");
        assert.ok(result.flags.includes("regional-request-not-successful"));
        held++;
      } else {
        assert.equal(result.decision, "publish", region.id + " " + model.key);
        eligible++;
      }
    }
  }
  assert.equal(eligible, 159);
  assert.equal(held, 1);
});

test("an older incoming model cycle is rejected without blocking the other model lane", () => {
  const region = regions[0];
  const ec46 = models[0];
  const seas5 = models[1];
  const ec46Old = {
    modelInitialisedAt: "2026-11-29T00:00:00.000Z",
    modelModifiedAt: "2026-11-30T20:00:00.000Z"
  };
  const blocked = candidate(region, ec46, {
    incomingRecord: ec46Old,
    currentRecord: incomingFor(ec46)
  });
  const independent = candidate(region, seas5);
  assert.equal(blocked.decision, "reject");
  assert.equal(blocked.publishEligible, false);
  assert.equal(independent.decision, "publish");
  assert.equal(independent.publishEligible, true);
});

test("missing source timestamps hold only the affected model lane", () => {
  const region = regions[1];
  const ec46 = models[0];
  const seas5 = models[1];
  const blocked = candidate(region, ec46, {
    regionalFetchedAt: null,
    providerIssuedAt: null
  });
  const independent = candidate(region, seas5);
  assert.equal(blocked.decision, "hold");
  assert.ok(blocked.flags.includes("regional-fetch-timestamp-missing-or-invalid"));
  assert.ok(blocked.flags.includes("provider-issued-at-missing-or-invalid"));
  assert.equal(independent.decision, "publish");
});

test("the real 80-region artifact still holds all 160 lanes with missing provider provenance", () => {
  let held = 0;
  for (const region of regions) {
    for (const model of models) {
      const result = candidate(region, model, {
        providerResponseModel: null,
        providerIssuedAt: null
      });
      assert.equal(result.decision, "hold");
      assert.equal(result.publishEligible, false);
      held++;
    }
  }
  assert.equal(held, 160);
});
