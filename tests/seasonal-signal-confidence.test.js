import test from "node:test";
import assert from "node:assert/strict";
import {
  classifySeasonalField,
  classifySeasonalRegion,
  buildSeasonalHorizonCoverage,
  seasonalSignalEpsilon
} from "../assets/js/seasonal-signal-confidence.js";

test("seasonal field is stable only with full coverage and no direction mismatch", () => {
  assert.equal(classifySeasonalField({
    weeklyPeriods: 4, monthlyPeriods: 3, reversalCount: 0, opposedCount: 0
  }).classification, "directionally-stable");
  assert.equal(classifySeasonalField({
    weeklyPeriods: 4, monthlyPeriods: 3, reversalCount: 1, opposedCount: 0
  }).classification, "mixed-signals");
  assert.equal(classifySeasonalField({
    weeklyPeriods: 4, monthlyPeriods: 3, reversalCount: 0, opposedCount: 2
  }).classification, "mixed-signals");
});

test("seasonal field reports insufficient data instead of masking missing coverage", () => {
  assert.equal(classifySeasonalField({
    weeklyPeriods: 3, monthlyPeriods: 3, reversalCount: 0, opposedCount: 0
  }).classification, "insufficient-data");
  assert.equal(classifySeasonalField({
    weeklyPeriods: 4, monthlyPeriods: 3, insufficientOverlapCount: 1
  }).classification, "insufficient-data");
  assert.equal(classifySeasonalField({
    weeklyPeriods: 4, monthlyPeriods: 3, status: "partial"
  }).classification, "insufficient-data");
});

test("regional classification takes the more cautious field status", () => {
  assert.equal(classifySeasonalRegion({
    temperature: { classification: "directionally-stable" },
    precipitation: { classification: "mixed-signals" }
  }).classification, "mixed-signals");
  assert.equal(classifySeasonalRegion({
    temperature: { classification: "mixed-signals" },
    precipitation: { classification: "insufficient-data" }
  }).classification, "insufficient-data");
});

test("horizon coverage explicitly preserves the EC46 D42-D45 boundary gap", () => {
  const rows = buildSeasonalHorizonCoverage("2026-12-01");
  assert.deepEqual(rows.map(row => row.horizon), ["D17-D41", "D42-D45", "D46-D90"]);
  assert.equal(rows[0].start, "2026-12-17");
  assert.equal(rows[0].end, "2027-01-10");
  assert.equal(rows[1].availability, "boundary-gap");
  assert.equal(rows[1].start, "2027-01-11");
  assert.equal(rows[1].end, "2027-01-14");
  assert.equal(rows[2].source, "ECMWF SEAS5");
  assert.equal(rows[2].temporalResolution, "monthly");
});

test("classification tolerances are explicit and not impact thresholds", () => {
  assert.equal(seasonalSignalEpsilon("temperatureAnomalyC"), 0.1);
  assert.equal(seasonalSignalEpsilon("precipitationAnomaly"), 0.5);
});
