import test from "node:test";
import assert from "node:assert/strict";
import { buildMonthlyTrendInterpretation, monthlyTrendEpsilon } from "../assets/js/seasonal-monthly-interpretation.js";

const rows = [
  { month: "2027-01", temperatureAnomalyC: 0.6, precipitationAnomaly: 12, precipitationAnomalyUnit: "mm", units: { temperatureAnomalyC: "°C" }, sourceEvidence: { source: "Open-Meteo Seasonal Forecast API", sourceVersion: "ecmwf_seas5", modelFamily: "ECMWF-SEAS5" }, modelFamily: "ECMWF-SEAS5" },
  { month: "2027-02", temperatureAnomalyC: -0.3, precipitationAnomaly: -4, precipitationAnomalyUnit: "mm", units: { temperatureAnomalyC: "°C" }, sourceEvidence: { source: "Open-Meteo Seasonal Forecast API", sourceVersion: "ecmwf_seas5", modelFamily: "ECMWF-SEAS5" }, modelFamily: "ECMWF-SEAS5" },
  { month: "2027-03", temperatureAnomalyC: 0.02, precipitationAnomaly: 0.1, precipitationAnomalyUnit: "mm", units: { temperatureAnomalyC: "°C" }, sourceEvidence: { source: "Open-Meteo Seasonal Forecast API", sourceVersion: "ecmwf_seas5", modelFamily: "ECMWF-SEAS5" }, modelFamily: "ECMWF-SEAS5" }
];

test("D46-D90 interpretation preserves each month and mixed monthly directions", () => {
  const result = buildMonthlyTrendInterpretation({ monthlySignals: rows, referenceDate: "2026-12-01" });
  assert.deepEqual(result.horizon, { start: "2027-01-15", end: "2027-03-01", temporalResolution: "monthly" });
  assert.deepEqual(result.months.map(row => row.month), ["2027-01", "2027-02", "2027-03"]);
  assert.deepEqual(result.months.map(row => row.temperature.label), ["偏暖", "偏冷", "接近正常"]);
  assert.deepEqual(result.months.map(row => row.precipitation.label), ["偏濕", "偏乾", "接近正常"]);
  assert.equal(result.temperature.direction, "mixed-by-month");
  assert.equal(result.precipitation.direction, "mixed-by-month");
  assert.equal(result.availableMonthCount, 3);
});

test("missing calendar month is not filled or interpolated", () => {
  const result = buildMonthlyTrendInterpretation({ monthlySignals: rows.slice(0, 2), referenceDate: "2026-12-01" });
  assert.deepEqual(result.missingMonths, ["2027-03"]);
  assert.equal(result.temperature.direction, "insufficient-data");
  assert.equal(result.months[2].status, "missing-month");
});

test("unknown precipitation units are not assigned wet/dry labels", () => {
  const input = rows.map(row => ({ ...row }));
  input[0].precipitationAnomalyUnit = null;
  const result = buildMonthlyTrendInterpretation({ monthlySignals: input, referenceDate: "2026-12-01" });
  assert.equal(result.months[0].precipitation.label, "單位未確認");
  assert.equal(result.precipitation.direction, "insufficient-data");
});

test("duplicate months fail closed and source provenance is retained", () => {
  const result = buildMonthlyTrendInterpretation({
    monthlySignals: [...rows, rows[0]], referenceDate: "2026-12-01"
  });
  assert.equal(result.months[0].status, "duplicate-month");
  assert.deepEqual(result.sourceVersions, ["ecmwf_seas5"]);
});

test("interpretation tolerances are explicit", () => {
  assert.equal(monthlyTrendEpsilon("temperatureAnomalyC"), 0.1);
  assert.equal(monthlyTrendEpsilon("precipitationAnomaly"), 0.5);
});
