import test from "node:test";
import assert from "node:assert/strict";
import { restoreSeasonalAuditBatch } from "../assets/js/seasonal-audit-cache.js";

const makeReport = () => ({
  requestedRegions: 80,
  regions: Array.from({ length: 80 }, (_, index) => ({
    region: { id: "JP-TEST-" + String(index + 1).padStart(2, "0"), countryCode: "JP", timezone: "Asia/Tokyo" },
    status: index === 79 ? "unavailable" : "complete",
    weeklySignals: [{ validFrom: "2026-12-14", validTo: "2026-12-20", temperatureAnomalyC: 1.2 }],
    monthlySignals: [{ month: "2027-01", temperatureAnomalyC: 0.8 }],
    quality: { weekly: "ok" },
    fetchedAt: "2026-12-01T07:00:00.000Z",
    sourceEvidence: { weekly: { requestedModel: "ecmwf_ec46" } }
  }))
});

test("restores all 80 regions and preserves the original model signal values", () => {
  const batch = restoreSeasonalAuditBatch(makeReport());
  assert.equal(batch.requestedRegions, 80);
  assert.equal(batch.results.length, 80);
  assert.equal(batch.status, "partial");
  assert.deepEqual(batch.results[0].weeklySignals[0], {
    validFrom: "2026-12-14", validTo: "2026-12-20", temperatureAnomalyC: 1.2
  });
  assert.equal(batch.results[0].monthlySignals[0].temperatureAnomalyC, 0.8);
  assert.equal(batch.results[0].sourceEvidence.weekly.requestedModel, "ecmwf_ec46");
});

test("rejects a report with fewer than 80 region records", () => {
  const report = makeReport();
  report.regions.pop();
  report.requestedRegions = 79;
  assert.throws(() => restoreSeasonalAuditBatch(report), /missing or incomplete/);
});

test("rejects duplicate region identifiers", () => {
  const report = makeReport();
  report.regions[79].region.id = report.regions[0].region.id;
  assert.throws(() => restoreSeasonalAuditBatch(report), /duplicate region IDs/);
});

test("rejects artifacts that omit raw weekly or monthly signals", () => {
  const report = makeReport();
  delete report.regions[0].weeklySignals;
  assert.throws(() => restoreSeasonalAuditBatch(report), /missing raw weekly\/monthly signals/);
});

test("preserves unavailable regions as unavailable and does not synthesize signals", () => {
  const report = makeReport();
  report.regions[79].weeklySignals = [];
  report.regions[79].monthlySignals = [];
  const batch = restoreSeasonalAuditBatch(report);
  const failed = batch.results[79];
  assert.equal(failed.status, "unavailable");
  assert.deepEqual(failed.weeklySignals, []);
  assert.deepEqual(failed.monthlySignals, []);
});
