import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeDailyClimateNormal, normalizeWeeklySignal, normalizeMonthlySignal,
  normalizeForecastEvidence, normalizeOpenMeteoSeasonalPayload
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

test("Open-Meteo monthly temperature anomaly uses returned units and explicit month keys", () => {
  const mapped = normalizeOpenMeteoSeasonalPayload({
    model: "ecmwf_seasonal_seamless",
    monthly: {
      time: ["2027-01-01", "2027-02-01"],
      temperature_2m_anomaly: [1.1, -0.4],
      precipitation_anomaly: [12, -5],
      precipitation_efi: [0.7, -0.2]
    },
    monthly_units: {
      temperature_2m_anomaly: "°C",
      precipitation_anomaly: "mm"
    }
  });
  assert.equal(mapped.monthlySignals.length, 2);
  assert.equal(mapped.monthlySignals[0].month, "2027-01");
  assert.equal(mapped.monthlySignals[0].temperatureAnomalyC, 1.1);
  assert.equal(mapped.monthlySignals[0].sourceEvidence.modelFamily, "ECMWF-SEAS5");
  assert.equal(mapped.monthlySignals[0].precipitationAnomaly, 12);
  assert.equal(mapped.monthlySignals[0].precipitationEfi, 0.7);
  assert.equal(mapped.monthlySignals[0].wetDayFrequencyAnomalyPp, null);
});

test("Open-Meteo weekly rows without explicit validTo are rejected rather than assigned guessed periods", () => {
  const mapped = normalizeOpenMeteoSeasonalPayload({
    weekly: {
      time: ["2027-01-01", "2027-01-08"],
      temperature_2m_anomaly: [0.8, 1.2],
      precipitation_anomaly: [5, 10]
    },
    weekly_units: { temperature_2m_anomaly: "°C", precipitation_anomaly: "mm" }
  });
  assert.equal(mapped.weeklySignals.length, 0);
  assert.equal(mapped.quality.weeklyRejectedMissingValidTo, 2);
});

test("Open-Meteo weekly rows are accepted only when explicit validTo is supplied", () => {
  const mapped = normalizeOpenMeteoSeasonalPayload({
    weekly: {
      time: ["2027-01-01"],
      validTo: ["2027-01-07"],
      temperature_2m_anomaly: [0.8],
      precipitation_anomaly: [5],
      precipitation_efi: [0.6]
    },
    weekly_units: { temperature_2m_anomaly: "°C", precipitation_anomaly: "mm" }
  });
  assert.equal(mapped.weeklySignals.length, 1);
  assert.equal(mapped.weeklySignals[0].validFrom, "2027-01-01");
  assert.equal(mapped.weeklySignals[0].validTo, "2027-01-07");
  assert.equal(mapped.weeklySignals[0].sourceEvidence.modelFamily, "ECMWF-EC46");
  assert.equal(mapped.weeklySignals[0].precipitationEfi, 0.6);
});

test("Open-Meteo unit mismatches do not create normalized temperature anomalies", () => {
  const mapped = normalizeOpenMeteoSeasonalPayload({
    monthly: { time: ["2027-01-01"], temperature_2m_anomaly: [1.4] },
    monthly_units: { temperature_2m_anomaly: "°F" }
  });
  assert.equal(mapped.monthlySignals.length, 1);
  assert.equal(mapped.monthlySignals[0].temperatureAnomalyC, null);
});

test("Open-Meteo course response camel-case unit metadata is accepted", () => {
  const mapped = normalizeOpenMeteoSeasonalPayload({
    model: "ecmwf_seasonal_seamless",
    monthly: { time: ["2027-03-01"], temperature_2m_anomaly: [0.6] },
    monthlyUnits: { temperature_2m_anomaly: "°C" }
  });
  assert.equal(mapped.monthlySignals.length, 1);
  assert.equal(mapped.monthlySignals[0].temperatureAnomalyC, 0.6);
});
