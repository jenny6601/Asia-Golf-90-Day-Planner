import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { resolveRegionalLaneUpdate } from "../assets/js/source-freshness-guard.js";

const registry = JSON.parse(fs.readFileSync("config/global/weather-subregions.json", "utf8"));
const regions = registry.countries.flatMap(country => country.subregions);
const models = ["ecmwf_ec46", "ecmwf_seas5"];
const fresh = { publishEligible: true };
const old = { modelInitialisedAt: "2026-11-30T00:00:00.000Z", modelModifiedAt: "2026-11-30T03:00:00.000Z" };
const newer = { modelInitialisedAt: "2026-12-01T00:00:00.000Z", modelModifiedAt: "2026-12-01T03:00:00.000Z" };

test("B2.13.22 exercises all 80 regions and both independent model lanes", () => {
  assert.equal(registry.countries.length, 8);
  assert.equal(regions.length, 80);
  assert.equal(new Set(regions.map(r => r.id)).size, 80);
  assert.equal(models.length * regions.length, 160);
});

test("a newer model version replaces the previous lane record", () => {
  const result = resolveRegionalLaneUpdate({
    requestStatus: "success", sourceAssessment: fresh,
    currentRecord: old, incomingRecord: newer
  });
  assert.equal(result.decision, "publish");
  assert.equal(result.publishEligible, true);
  assert.equal(result.retainCurrent, false);
});

test("an identical model version is idempotent and retains the current record", () => {
  const result = resolveRegionalLaneUpdate({
    requestStatus: "success", sourceAssessment: fresh,
    currentRecord: newer, incomingRecord: newer
  });
  assert.equal(result.decision, "retain-current");
  assert.equal(result.reason, "identical-model-version");
  assert.equal(result.retainCurrent, true);
});

test("older cycle and older same-cycle modification never overwrite current data", () => {
  const olderCycle = { modelInitialisedAt: "2026-11-29T00:00:00.000Z", modelModifiedAt: "2026-11-29T04:00:00.000Z" };
  const olderModification = { modelInitialisedAt: newer.modelInitialisedAt, modelModifiedAt: "2026-12-01T02:00:00.000Z" };
  for (const incomingRecord of [olderCycle, olderModification]) {
    const result = resolveRegionalLaneUpdate({
      requestStatus: "success", sourceAssessment: fresh,
      currentRecord: newer, incomingRecord
    });
    assert.equal(result.decision, "retain-current");
    assert.equal(result.retainCurrent, true);
    assert.equal(result.publishEligible, false);
  }
});

test("failed request retains last known-good record instead of deleting it", () => {
  const result = resolveRegionalLaneUpdate({
    requestStatus: "failed", sourceAssessment: fresh,
    currentRecord: newer, incomingRecord: null
  });
  assert.equal(result.decision, "retain-current");
  assert.equal(result.retainCurrent, true);
  assert.equal(result.reason, "incoming-request-not-successful");
});

test("stale or incomplete incoming evidence retains current data", () => {
  const result = resolveRegionalLaneUpdate({
    requestStatus: "success", sourceAssessment: { publishEligible: false },
    currentRecord: newer, incomingRecord: {
      modelInitialisedAt: "2026-12-02T00:00:00.000Z",
      modelModifiedAt: "2026-12-02T03:00:00.000Z"
    }
  });
  assert.equal(result.decision, "retain-current");
  assert.equal(result.retainCurrent, true);
  assert.equal(result.reason, "incoming-source-not-publishable");
});

test("without a valid last known-good record, failed updates are held safely", () => {
  const result = resolveRegionalLaneUpdate({
    requestStatus: "failed", sourceAssessment: fresh,
    currentRecord: null, incomingRecord: null
  });
  assert.equal(result.decision, "hold");
  assert.equal(result.retainCurrent, false);
});

test("one lane failure does not block the paired model lane across all regions", () => {
  let published = 0;
  let retained = 0;
  for (const region of regions) {
    for (const model of models) {
      const failed = region.id === regions[23].id && model === "ecmwf_ec46";
      const result = resolveRegionalLaneUpdate({
        requestStatus: failed ? "failed" : "success",
        sourceAssessment: fresh, currentRecord: old,
        incomingRecord: newer
      });
      if (failed) {
        assert.equal(result.decision, "retain-current");
        retained++;
      } else {
        assert.equal(result.decision, "publish");
        published++;
      }
    }
  }
  assert.equal(published, 159);
  assert.equal(retained, 1);
});
