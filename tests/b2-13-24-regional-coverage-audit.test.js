import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { auditRegionalLaneCoverage } from "../assets/js/source-freshness-guard.js";

const registry = JSON.parse(fs.readFileSync("config/global/weather-subregions.json", "utf8"));
const regions = registry.countries.flatMap(country => country.subregions);
const regionIds = regions.map(region => region.id);
const models = ["ecmwf_ec46", "ecmwf_seas5"];
const record = (regionId, model, overrides = {}) => ({
  regionId, model,
  modelInitialisedAt: "2026-12-01T00:00:00.000Z",
  modelModifiedAt: "2026-12-01T03:00:00.000Z",
  ...overrides
});
const fullSnapshot = () => regions.flatMap(region => models.map(model => record(region.id, model)));

test("B2.13.24 expected inventory is 80 regions and 160 model lanes", () => {
  assert.equal(registry.countries.length, 8);
  assert.equal(regions.length, 80);
  assert.equal(new Set(regionIds).size, 80);
  const result = auditRegionalLaneCoverage({ expectedRegionIds: regionIds, models, laneRecords: fullSnapshot() });
  assert.equal(result.complete, true);
  assert.equal(result.expectedLaneCount, 160);
  assert.equal(result.observedRecordCount, 160);
  assert.equal(result.missing.length, 0);
});

test("a split snapshot across four 20-region batches is complete when recombined", () => {
  const batches = [];
  for (let i = 0; i < 4; i++) {
    batches.push(regions.slice(i * 20, (i + 1) * 20)
      .flatMap(region => models.map(model => record(region.id, model))));
  }
  const recombined = batches.flat();
  const result = auditRegionalLaneCoverage({ expectedRegionIds: regionIds, models, laneRecords: recombined });
  assert.equal(result.complete, true);
  assert.equal(result.uniqueExpectedLaneCount, 160);
});

test("missing one model lane is reported explicitly without declaring coverage complete", () => {
  const records = fullSnapshot();
  records.splice(37, 1);
  const result = auditRegionalLaneCoverage({ expectedRegionIds: regionIds, models, laneRecords: records });
  assert.equal(result.complete, false);
  assert.equal(result.missing.length, 1);
  assert.match(result.missing[0], /::/);
  assert.equal(result.observedRecordCount, 159);
});

test("duplicate lane records are reported rather than silently counted twice", () => {
  const records = fullSnapshot();
  records.push({ ...records[0] });
  const result = auditRegionalLaneCoverage({ expectedRegionIds: regionIds, models, laneRecords: records });
  assert.equal(result.complete, false);
  assert.equal(result.duplicates.length, 1);
  assert.equal(result.duplicates[0].count, 2);
});

test("unexpected region or model keys are reported", () => {
  const records = fullSnapshot();
  records.push(record("UNREGISTERED-REGION", "ecmwf_ec46"));
  records.push(record(regionIds[0], "unknown-model"));
  const result = auditRegionalLaneCoverage({ expectedRegionIds: regionIds, models, laneRecords: records });
  assert.equal(result.complete, false);
  assert.equal(result.unexpected.length, 2);
});

test("malformed identifiers and invalid model timestamps are reported", () => {
  const records = fullSnapshot();
  records.push({ regionId: "", model: "ecmwf_ec46" });
  records[0] = record(records[0].regionId, records[0].model, { modelModifiedAt: "not-a-time" });
  const result = auditRegionalLaneCoverage({ expectedRegionIds: regionIds, models, laneRecords: records });
  assert.equal(result.complete, false);
  assert.equal(result.malformed.length, 1);
  assert.equal(result.invalid.length, 1);
});

test("empty snapshot reports all 160 lanes missing", () => {
  const result = auditRegionalLaneCoverage({ expectedRegionIds: regionIds, models, laneRecords: [] });
  assert.equal(result.complete, false);
  assert.equal(result.missing.length, 160);
  assert.equal(result.uniqueExpectedLaneCount, 0);
});

test("coverage audit is read-only and does not mutate supplied snapshot", () => {
  const records = fullSnapshot();
  const before = structuredClone(records);
  auditRegionalLaneCoverage({ expectedRegionIds: regionIds, models, laneRecords: records });
  assert.deepEqual(records, before);
});
