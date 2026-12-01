import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeDailyClimateNormal, normalizeWeeklySignal, normalizeMonthlySignal,
  normalizeForecastEvidence, normalizeOpenMeteoSeasonalPayload,
  normalizeStoredEra5RegionDailyNormals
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

import { readFileSync } from "node:fs";

const storedEra5Normals = JSON.parse(readFileSync(
  new URL("../public/data/long-range/era5-1991-2020-normals.json", import.meta.url), "utf8"
));

test("stored ERA5 region normals map to exact local dates with explicit source provenance", () => {
  const rows = normalizeStoredEra5RegionDailyNormals(
    storedEra5Normals, "JP-OKI-MAIN-NORTH", ["2027-01-01", "2027-02-28", "2027-03-01"]
  );
  assert.equal(rows.length, 3);
  assert.equal(rows[0].date, "2027-01-01");
  assert.equal(rows[0].highMeanC, storedEra5Normals.regions["JP-OKI-MAIN-NORTH"].daily[0].highMean);
  assert.equal(rows[0].wetDayFrequencyPct, storedEra5Normals.regions["JP-OKI-MAIN-NORTH"].daily[0].rainFrequency);
  assert.equal(rows[0].sampleYears, 30);
  assert.equal(rows[0].highStdC, null);
  assert.equal(rows[0].lowStdC, null);
  assert.equal(rows[0].sourceEvidence.model, "ERA5 reanalysis");
  assert.equal(rows[0].units.highMeanC, "°C");
});

test("leap day maps to the mean of February 28 and March 1 without shifting later dates", () => {
  const region = storedEra5Normals.regions["JP-OKI-MAIN-NORTH"];
  const rows = normalizeStoredEra5RegionDailyNormals(
    storedEra5Normals, "JP-OKI-MAIN-NORTH", ["2028-02-28", "2028-02-29", "2028-03-01", "2028-03-02"]
  );
  assert.equal(rows[1].highMeanC, (region.daily[58].highMean + region.daily[59].highMean) / 2);
  assert.equal(rows[1].lowMeanC, (region.daily[58].lowMean + region.daily[59].lowMean) / 2);
  assert.equal(rows[1].wetDayFrequencyPct, (region.daily[58].rainFrequency + region.daily[59].rainFrequency) / 2);
  assert.equal(rows[2].highMeanC, region.daily[59].highMean);
  assert.equal(rows[3].highMeanC, region.daily[60].highMean);
});

test("stored ERA5 adapter fails closed for missing region, wrong model or incomplete date input", () => {
  assert.throws(() => normalizeStoredEra5RegionDailyNormals(storedEra5Normals, "JP-NOT-REGISTERED", ["2027-01-01"]));
  assert.throws(() => normalizeStoredEra5RegionDailyNormals({ ...storedEra5Normals, model: "ERA5-Land" }, "JP-OKI-MAIN-NORTH", ["2027-01-01"]));
  assert.throws(() => normalizeStoredEra5RegionDailyNormals(storedEra5Normals, "JP-OKI-MAIN-NORTH", ["2027-02-30"]));
});

test("normalized EC46 weekly evidence retains the documented seven-day period-end derivation", () => {
  const result = normalizeOpenMeteoSeasonalPayload({
    model: "ecmwf_seasonal_seamless",
    weekly_units: { temperature_2m_anomaly: "°C" },
    weekly: {
      time: ["2026-12-14"],
      validTo: ["2026-12-20"],
      periodEndDerivation: "open-meteo-documented-weekly-7-day-axis",
      temperature_2m_anomaly: [0.6]
    }
  });
  assert.equal(result.weeklySignals.length, 1);
  assert.equal(result.weeklySignals[0].validFrom, "2026-12-14");
  assert.equal(result.weeklySignals[0].validTo, "2026-12-20");
  assert.equal(result.weeklySignals[0].sourceEvidence.validToDerivation,
    "open-meteo-documented-weekly-7-day-axis");
  assert.equal(result.weeklySignals[0].modelFamily, "ECMWF-EC46");
});


test("Open-Meteo temperature anomaly accepts Kelvin difference units without changing delta magnitude", () => {
  const mapped = normalizeOpenMeteoSeasonalPayload({
    model: "ecmwf_ec46",
    weekly: {
      time: ["2027-01-04"], validTo: ["2027-01-10"],
      temperature_2m_anomaly: [1.25]
    },
    weekly_units: { temperature_2m_anomaly: "K" }
  }, { model: "ecmwf_ec46" });
  assert.equal(mapped.weeklySignals.length, 1);
  assert.equal(mapped.weeklySignals[0].temperatureAnomalyC, 1.25);
  assert.equal(mapped.weeklySignals[0].units.temperatureAnomalyC, "°C");
  assert.equal(mapped.weeklySignals[0].sourceEvidence.temperatureAnomalyInputUnit, "K");
});
