import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeDailyClimateNormal, normalizeWeeklySignal, normalizeMonthlySignal,
  normalizeForecastEvidence
} from "../assets/js/forecast-evidence-adapter.js";

const source = { source: "regional-climate-provider", sourceVersion: "v1" };

test("daily normal accepts only exact-date values with explicit compatible units", () => {
  const row = normalizeDailyClimateNormal({
    ...source, date: "2027-01-10", sampleYears: 25,
    values: { highMean: 24, lowMean: 17, highStd: 2, lowStd: 1.5, wetDayFrequency: 42 },
    units: { highMean: "°C", lowMean: "celsius", highStd: "C", lowStd: "degC", wetDayFrequency: "%" }
  });
  assert.equal(row.highMeanC, 24);
  assert.equal(row.wetDayFrequencyPct, 42);
  assert.equal(row.sampleYears, 25);
});

test("daily normal rejects missing provenance, invalid date and incompatible units", () => {
  const base = {
    ...source, date: "2027-01-10",
    values: { highMean: 24, lowMean: 17 }, units: { highMean: "F", lowMean: "°C" }
  };
  assert.equal(normalizeDailyClimateNormal(base).highMeanC, null);
  assert.equal(normalizeDailyClimateNormal({ ...base, date: "2027-02-30" }), null);
  assert.equal(normalizeDailyClimateNormal({ ...base, source: "" }), null);
  assert.equal(normalizeDailyClimateNormal({
    ...base, values: { highMean: 24 }, units: { highMean: "F" }
  }), null);
});

test("weekly signal requires explicit valid date boundaries and Celsius metadata", () => {
  const row = normalizeWeeklySignal({
    ...source, validFrom: "2027-01-01", validTo: "2027-01-07",
    temperatureAnomaly: 1.2, wetDayFrequencyAnomaly: 8,
    units: { temperatureAnomaly: "°C", wetDayFrequencyAnomaly: "pp" }
  });
  assert.equal(row.temperatureAnomalyC, 1.2);
  assert.equal(row.wetDayFrequencyAnomalyPp, 8);
  assert.equal(normalizeWeeklySignal({
    ...source, validFrom: "2027-01-01", temperatureAnomaly: 1,
    units: { temperatureAnomaly: "°C" }
  }), null);
});

test("monthly signal requires an exact month key and declared units", () => {
  const row = normalizeMonthlySignal({
    ...source, month: "2027-02", temperatureAnomaly: -0.8,
    units: { temperatureAnomaly: "celsius" }
  });
  assert.equal(row.month, "2027-02");
  assert.equal(row.temperatureAnomalyC, -0.8);
  assert.equal(normalizeMonthlySignal({ ...source, month: "2027-13" }), null);
});

test("precipitation anomaly and EFI are preserved, never converted to wet-day pp", () => {
  const row = normalizeWeeklySignal({
    ...source, validFrom: "2027-01-01", validTo: "2027-01-07",
    precipitationAnomaly: 13, precipitationEfi: 0.72,
    units: { precipitationAnomaly: "mm" }
  });
  assert.equal(row.precipitationAnomaly, 13);
  assert.equal(row.precipitationAnomalyUnit, "mm");
  assert.equal(row.precipitationEfi, 0.72);
  assert.equal(row.wetDayFrequencyAnomalyPp, null);
});

test("wet-day frequency anomaly accepts percentage points only", () => {
  const bad = normalizeWeeklySignal({
    ...source, validFrom: "2027-01-01", validTo: "2027-01-07",
    wetDayFrequencyAnomaly: 10, units: { wetDayFrequencyAnomaly: "%" }
  });
  const good = normalizeWeeklySignal({
    ...source, validFrom: "2027-01-01", validTo: "2027-01-07",
    wetDayFrequencyAnomaly: 10, units: { wetDayFrequencyAnomaly: "percentage_points" }
  });
  assert.equal(bad.wetDayFrequencyAnomalyPp, null);
  assert.equal(good.wetDayFrequencyAnomalyPp, 10);
});

test("batch normalization drops malformed evidence and retains only normalized records", () => {
  const result = normalizeForecastEvidence({
    climateNormals: [{ ...source, date: "2027-01-01", values: { highMean: 20 }, units: { highMean: "°C" } }],
    weeklySignals: [{ ...source, validFrom: "2027-01-01", validTo: "2027-01-07", temperatureAnomaly: 1, units: { temperatureAnomaly: "°C" } }, { validFrom: "2027-01-01" }],
    monthlySignals: [{ ...source, month: "2027-01", temperatureAnomaly: 0.5, units: { temperatureAnomaly: "°C" } }]
  });
  assert.equal(result.climateNormals.length, 1);
  assert.equal(result.weeklySignals.length, 1);
  assert.equal(result.monthlySignals.length, 1);
});

import { buildForecastPlan } from "../assets/js/forecast-engine.js";

test("normalized evidence can feed the D17-D90 orchestrator without reinterpretation", () => {
  const normalized = normalizeForecastEvidence({
    climateNormals: [{
      ...source, date: "2027-01-01", sampleYears: 20,
      values: { highMean: 23, lowMean: 16, highStd: 2, lowStd: 1.5, wetDayFrequency: 38 },
      units: { highMean: "°C", lowMean: "°C", highStd: "°C", lowStd: "°C", wetDayFrequency: "%" }
    }],
    weeklySignals: [{
      ...source, validFrom: "2027-01-01", validTo: "2027-01-07",
      temperatureAnomaly: 1, precipitationAnomaly: 14, precipitationEfi: 0.8,
      units: { temperatureAnomaly: "°C", precipitationAnomaly: "mm" }
    }]
  });
  const plan = buildForecastPlan({
    countryCode: "JP", subregionId: "JP-OKI-MAIN-NORTH", timezone: "Asia/Tokyo",
    referenceDate: "2026-12-16", dates: ["2027-01-01"],
    climateNormals: normalized.climateNormals,
    weeklySignals: normalized.weeklySignals
  });
  const record = plan.records[0];
  assert.equal(record.leadDay, 17);
  assert.equal(record.status, "available");
  assert.equal(record.weather.temperatureMaxEstimateC, 24);
  assert.equal(record.weather.wetDayFrequencyEstimatePct, 38);
  assert.equal(record.weather.precipitationAmountEstimateMm, null);
  assert.equal(record.policy.dailyRainProbabilityPct, null);
});
