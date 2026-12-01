import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { assessSourceFreshness, assessRegionalLanePublication } from "../assets/js/source-freshness-guard.js";

const evidence = JSON.parse(fs.readFileSync("artifacts/b2-13/real-source-publication-evidence-2026-12-01.json", "utf8"));
const registry = JSON.parse(fs.readFileSync("config/global/weather-subregions.json", "utf8"));
const latest = evidence.latestRealAudit;
const regions = registry.countries.flatMap(country => country.subregions.map(region => ({ ...region, countryCode: country.countryCode })));
const models = [
  { key: "ec46", id: "ecmwf_ec46", interval: evidence.policy.ec46UpdateIntervalSeconds, grace: evidence.policy.ec46GraceSeconds },
  { key: "seas5", id: "ecmwf_seas5", interval: evidence.policy.seas5UpdateIntervalSeconds, grace: evidence.policy.seas5GraceSeconds }
];
const freshness = model => {
  const meta = latest.modelMetadata[model.key];
  return assessSourceFreshness({
    requestedModel: model.id, expectedModel: model.id,
    modelInitialisedAt: meta.lastRunInitialisationTime,
    modelModifiedAt: meta.lastRunModificationTime,
    fetchedAt: meta.fetchedAt, updateIntervalSeconds: model.interval,
    graceSeconds: model.grace, now: evidence.policy.auditNow
  });
};

test("B2.13.20 evaluates 80 regions as 160 independent model lanes", () => {
  assert.equal(regions.length, 80);
  assert.equal(models.length, 2);
  assert.equal(regions.length * models.length, 160);
  assert.notEqual(models[0].interval, models[1].interval);
});

test("real evidence keeps every lane held when provider responseModel and issuedAt are absent", () => {
  let held = 0;
  for (const region of regions) {
    for (const model of models) {
      const meta = latest.modelMetadata[model.key];
      const result = assessRegionalLanePublication({
        regionId: region.id, requestedModel: model.id, expectedModel: model.id,
        regionalRequestStatus: "success",
        regionalFetchedAt: "2026-12-01T07:50:00.000Z",
        providerResponseModel: null, providerIssuedAt: null,
        sourceFreshness: freshness(model),
        incomingRecord: { modelInitialisedAt: meta.lastRunInitialisationTime, modelModifiedAt: meta.lastRunModificationTime }
      });
      assert.equal(result.decision, "hold", region.id + " " + model.key);
      assert.equal(result.publishEligible, false);
      assert.ok(result.flags.includes("provider-response-model-not-reported"));
      assert.ok(result.flags.includes("provider-issued-at-missing-or-invalid"));
      held++;
    }
  }
  assert.equal(held, 160);
});

test("complete fresh lane with matching model and timestamps can pass the isolated gate", () => {
  const model = models[0];
  const meta = latest.modelMetadata[model.key];
  const result = assessRegionalLanePublication({
    regionId: "JP-TEST", requestedModel: model.id, expectedModel: model.id,
    regionalRequestStatus: "success", regionalFetchedAt: "2026-12-01T07:50:00.000Z",
    providerResponseModel: model.id, providerIssuedAt: meta.lastRunModificationTime,
    sourceFreshness: freshness(model),
    incomingRecord: { modelInitialisedAt: meta.lastRunInitialisationTime, modelModifiedAt: meta.lastRunModificationTime }
  });
  assert.equal(result.decision, "publish");
  assert.equal(result.publishEligible, true);
});

test("missing regional fetch time blocks even if global model metadata is fresh", () => {
  const model = models[0];
  const meta = latest.modelMetadata[model.key];
  const result = assessRegionalLanePublication({
    regionId: "JP-TEST", requestedModel: model.id, expectedModel: model.id,
    regionalRequestStatus: "success", regionalFetchedAt: null,
    providerResponseModel: model.id, providerIssuedAt: meta.lastRunModificationTime,
    sourceFreshness: freshness(model),
    incomingRecord: { modelInitialisedAt: meta.lastRunInitialisationTime, modelModifiedAt: meta.lastRunModificationTime }
  });
  assert.equal(result.decision, "hold");
  assert.ok(result.flags.includes("regional-fetch-timestamp-missing-or-invalid"));
});

test("wrong provider model echo blocks publication without affecting the other model lane", () => {
  const ec46 = models[0];
  const seas5 = models[1];
  const meta = latest.modelMetadata[ec46.key];
  const blocked = assessRegionalLanePublication({
    regionId: "JP-TEST", requestedModel: ec46.id, expectedModel: ec46.id,
    regionalRequestStatus: "success", regionalFetchedAt: "2026-12-01T07:50:00.000Z",
    providerResponseModel: seas5.id, providerIssuedAt: meta.lastRunModificationTime,
    sourceFreshness: freshness(ec46),
    incomingRecord: { modelInitialisedAt: meta.lastRunInitialisationTime, modelModifiedAt: meta.lastRunModificationTime }
  });
  assert.equal(blocked.decision, "hold");
  assert.ok(blocked.flags.includes("provider-response-model-mismatch"));
  assert.equal(freshness(seas5).status, "fresh");
});
