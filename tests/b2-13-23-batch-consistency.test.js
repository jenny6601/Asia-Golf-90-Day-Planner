import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { applyRegionalLaneBatch } from "../assets/js/source-freshness-guard.js";

const registry = JSON.parse(fs.readFileSync("config/global/weather-subregions.json", "utf8"));
const regions = registry.countries.flatMap(country => country.subregions);
const models = ["ecmwf_ec46", "ecmwf_seas5"];
const fresh = { publishEligible: true };
const v1 = { modelInitialisedAt: "2026-12-01T00:00:00.000Z", modelModifiedAt: "2026-12-01T02:00:00.000Z", revision: "v1" };
const v2 = { modelInitialisedAt: "2026-12-01T06:00:00.000Z", modelModifiedAt: "2026-12-01T08:00:00.000Z", revision: "v2" };
const v0 = { modelInitialisedAt: "2026-11-30T00:00:00.000Z", modelModifiedAt: "2026-11-30T02:00:00.000Z", revision: "v0" };
const update = (regionId, model, record, extra = {}) => ({
  regionId, model, requestStatus: "success", sourceAssessment: fresh,
  incomingRecord: record, ...extra
});

test("B2.13.23 batch scope is exactly 80 regions and 160 independent lanes", () => {
  assert.equal(registry.countries.length, 8);
  assert.equal(regions.length, 80);
  assert.equal(new Set(regions.map(r => r.id)).size, 80);
  assert.equal(regions.length * models.length, 160);
});

test("four sequential batches populate all 160 lanes without cross-lane collisions", () => {
  let records = {};
  for (let batch = 0; batch < 4; batch++) {
    const slice = regions.slice(batch * 20, (batch + 1) * 20);
    const updates = slice.flatMap(region => models.map(model => update(region.id, model, v1)));
    const result = applyRegionalLaneBatch({ currentRecords: records, updates });
    records = result.records;
    assert.equal(result.results.length, 40);
    assert.ok(result.results.every(item => item.decision === "publish"));
  }
  assert.equal(Object.keys(records).length, 160);
  for (const region of regions) for (const model of models) {
    assert.equal(records[region.id + "::" + model].revision, "v1");
  }
});

test("newer data arriving in later batches wins even if an older batch arrives afterward", () => {
  const key = regions[0].id + "::" + models[0];
  const first = applyRegionalLaneBatch({ currentRecords: {}, updates: [update(regions[0].id, models[0], v2)] });
  const delayed = applyRegionalLaneBatch({
    currentRecords: first.records,
    updates: [update(regions[0].id, models[0], v1)]
  });
  assert.equal(delayed.results[0].decision, "retain-current");
  assert.equal(delayed.records[key].revision, "v2");
});

test("replaying an identical batch is idempotent and preserves all current versions", () => {
  const updates = regions.flatMap(region => models.map(model => update(region.id, model, v1)));
  const first = applyRegionalLaneBatch({ currentRecords: {}, updates });
  const replay = applyRegionalLaneBatch({ currentRecords: first.records, updates });
  assert.equal(Object.keys(replay.records).length, 160);
  assert.ok(replay.results.every(item => item.decision === "retain-current" && item.retainCurrent));
  for (const key of Object.keys(first.records)) {
    assert.deepEqual(replay.records[key], first.records[key]);
  }
});

test("failed regional lanes retain old values while successful paired lanes advance", () => {
  const region = regions[31];
  const initial = applyRegionalLaneBatch({
    currentRecords: {},
    updates: models.map(model => update(region.id, model, v1))
  });
  const changed = applyRegionalLaneBatch({
    currentRecords: initial.records,
    updates: [
      update(region.id, models[0], null, { requestStatus: "failed" }),
      update(region.id, models[1], v2)
    ]
  });
  assert.equal(changed.results[0].decision, "retain-current");
  assert.equal(changed.records[region.id + "::" + models[0]].revision, "v1");
  assert.equal(changed.results[1].decision, "publish");
  assert.equal(changed.records[region.id + "::" + models[1]].revision, "v2");
});

test("invalid update keys are held and do not corrupt the snapshot", () => {
  const snapshot = { "JP-TEST::ecmwf_ec46": v1 };
  const result = applyRegionalLaneBatch({
    currentRecords: snapshot,
    updates: [{ regionId: "", model: "ecmwf_ec46", requestStatus: "success", sourceAssessment: fresh, incomingRecord: v2 }]
  });
  assert.equal(result.results[0].decision, "hold");
  assert.deepEqual(result.records, snapshot);
  assert.equal(snapshot["JP-TEST::ecmwf_ec46"].revision, "v1");
});

test("the batch helper does not mutate its input snapshot", () => {
  const snapshot = { "JP-TEST::ecmwf_ec46": v1 };
  const before = structuredClone(snapshot);
  applyRegionalLaneBatch({
    currentRecords: snapshot,
    updates: [update("JP-TEST", "ecmwf_ec46", v2)]
  });
  assert.deepEqual(snapshot, before);
});
