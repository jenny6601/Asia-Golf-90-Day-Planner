import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildForecastPlan, FORECAST_COUNTRIES } from "../assets/js/forecast-engine.js";
import {
  normalizeOpenMeteoSeasonalPayload,
  normalizeStoredEra5RegionDailyNormals
} from "../assets/js/forecast-evidence-adapter.js";

const registry = JSON.parse(readFileSync(new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"));
const normalsDataset = JSON.parse(readFileSync(
  new URL("../public/data/long-range/era5-1991-2020-normals.json", import.meta.url), "utf8"
));
const regions = registry.countries.flatMap(country =>
  country.subregions
    .filter(region => region.forecastExcluded !== true)
    .map(region => ({ countryCode: country.countryCode, ...region }))
);
const climateNormalRegionId = regionId =>
  regionId === "JP-OKI-OUTER-ISLANDS" ? "JP-OKI-OUTER-ISLANDS" : regionId;
const referenceDate = "2026-12-01";
const addDays = (date, offset) => {
  const value = new Date(date + "T12:00:00Z");
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
};
const dates90 = Array.from({ length: 90 }, (_, index) => addDays(referenceDate, index));
const weeklyStart = dates90[16];
const weeklyEnd = dates90[44];
const longMonths = [...new Set(dates90.slice(45).map(date => date.slice(0, 7)))];

// Deliberate contract fixtures: these validate the end-to-end mapping and horizon
// routing only. They are not live forecasts and are not published as forecast data.
const seasonal = normalizeOpenMeteoSeasonalPayload({
  model: "ecmwf_seasonal_seamless",
  weekly_units: { temperature_2m_anomaly: "°C", precipitation_anomaly: "mm" },
  monthly_units: { temperature_2m_anomaly: "°C", precipitation_anomaly: "mm" },
  weekly: {
    time: [weeklyStart],
    validTo: [weeklyEnd],
    temperature_2m_anomaly: [0.8],
    precipitation_anomaly: [12],
    precipitation_efi: [0.7]
  },
  monthly: {
    time: longMonths.map(month => month + "-01"),
    temperature_2m_anomaly: longMonths.map(() => -0.4),
    precipitation_anomaly: longMonths.map(() => -8),
    precipitation_efi: longMonths.map(() => -0.2)
  }
});

test("seasonal test fixtures normalize into distinct EC46 weekly and SEAS5 monthly signals", () => {
  assert.equal(seasonal.weeklySignals.length, 1);
  assert.equal(seasonal.monthlySignals.length, longMonths.length);
  assert.equal(seasonal.weeklySignals[0].modelFamily, "ECMWF-EC46");
  assert.equal(seasonal.monthlySignals[0].modelFamily, "ECMWF-SEAS5");
  assert.equal(seasonal.weeklySignals[0].temperatureAnomalyC, 0.8);
  assert.equal(seasonal.monthlySignals[0].temperatureAnomalyC, -0.4);
  assert.equal(seasonal.weeklySignals[0].precipitationAnomaly, 12);
  assert.equal(seasonal.weeklySignals[0].wetDayFrequencyAnomalyPp, null);
  assert.equal(seasonal.quality.weeklyRejectedMissingValidTo, 0);
});

test("all 79 active regions integrate seasonal signals across all 74 long-range dates with a four-day transition", () => {
  assert.equal(regions.length, 79);
  assert.deepEqual(registry.countries.map(row => row.countryCode).sort(), [...FORECAST_COUNTRIES].sort());
  let totalLongRangeRows = 0;

  for (const region of regions) {
    const timezone = region.candidateCoordinates.timezone;
    const climateNormals = normalizeStoredEra5RegionDailyNormals(
      normalsDataset, climateNormalRegionId(region.id), dates90.slice(16)
    );
    assert.equal(climateNormals.length, 74, region.id);
    assert.ok(climateNormals.every(row => row.sourceEvidence.regionId === climateNormalRegionId(region.id)), region.id);
    assert.ok(climateNormals.every(row => row.highStdC === null && row.lowStdC === null), region.id);

    const plan = buildForecastPlan({
      countryCode: region.countryCode,
      subregionId: region.id,
      timezone,
      referenceDate,
      dates: dates90,
      climateNormals,
      weeklySignals: seasonal.weeklySignals,
      monthlySignals: seasonal.monthlySignals,
      provenance: {
        climateNormal: { source: "stored-ERA5-1991-2020", model: "ERA5 reanalysis" },
        weeklySignal: { source: "Open-Meteo Seasonal Forecast API", modelFamily: "ECMWF-EC46", fixture: true },
        monthlySignal: { source: "Open-Meteo Seasonal Forecast API", modelFamily: "ECMWF-SEAS5", fixture: true }
      }
    });

    assert.equal(plan.records.length, 90, region.id);
    assert.equal(plan.counts.unavailable, 16, region.id);
    assert.equal(plan.counts.available, 74, region.id);
    assert.equal(plan.counts["boundary-gap"] ?? 0, 0, region.id);
    assert.equal(plan.status, "partial", region.id);

    const weeklyRows = plan.records.slice(16, 41);
    const gapRows = plan.records.slice(41, 45);
    const monthlyRows = plan.records.slice(45, 90);
    assert.equal(weeklyRows.length, 25, region.id);
    assert.equal(gapRows.length, 4, region.id);
    assert.ok(gapRows.every((row, index) => row.status === "available" && row.horizonBand === "D42-D45-BRIDGE" && row.evidence.bridgeSignal && row.policy.transitionBlendWeights.weekly === [1, 0.75, 0.5, 0.25][index]), region.id);
    assert.equal(monthlyRows.length, 45, region.id);

    for (const row of weeklyRows) {
      assert.equal(row.status, "available", region.id + " " + row.dateLocal);
      assert.equal(row.dailyEstimateOrigin, "regional-daily-estimator-v1");
      assert.equal(row.evidence.weeklySignal.modelFamily, "ECMWF-EC46");
      assert.equal(row.evidence.monthlySignal, null);
      assert.equal(row.weather.temperatureMaxEstimateC,
        Math.round((row.evidence.climateNormal.highMeanC + 0.8) * 10) / 10);
      assert.equal(row.confidenceByVariable.temperature, "low");
    }
    for (const row of monthlyRows) {
      assert.equal(row.status, "available", region.id + " " + row.dateLocal);
      assert.equal(row.dailyEstimateOrigin, "regional-daily-estimator-v1");
      assert.equal(row.evidence.weeklySignal, null);
      assert.equal(row.evidence.monthlySignal.modelFamily, "ECMWF-SEAS5");
      assert.equal(row.weather.temperatureMaxEstimateC,
        Math.round((row.evidence.climateNormal.highMeanC - 0.4) * 10) / 10);
      assert.equal(row.confidenceByVariable.temperature, "very-low");
    }

    const longRows = plan.records.slice(16);
    assert.ok(longRows.every(row => row.weather.precipitationAmountEstimateMm === null), region.id);
    assert.ok(longRows.every(row => row.weather.dailyRainProbabilityPct === undefined), region.id);
    assert.ok(longRows.every(row => row.policy.dailyRainProbabilityPct === null), region.id);
    assert.ok(longRows.every(row => row.weather.weatherCode === null), region.id);
    assert.ok(longRows.every(row => row.policy.rankingInputEligible === false), region.id);
    totalLongRangeRows += longRows.length;
  }

  assert.equal(totalLongRangeRows, 5846);
});

test("the four active Okinawa regions use the D42-D45 transition and exclude Yaeyama", () => {
  const okinawa = regions.filter(region => region.id.startsWith("JP-OKI-"));
  assert.equal(okinawa.length, 4);
  assert.ok(okinawa.some(region => region.id === "JP-OKI-OUTER-ISLANDS"));
  assert.ok(!okinawa.some(region => region.id === "JP-OKI-YAEYAMA"));
  for (const region of okinawa) {
    const normals = normalizeStoredEra5RegionDailyNormals(
      normalsDataset, climateNormalRegionId(region.id), dates90.slice(16)
    );
    const plan = buildForecastPlan({
      countryCode: "JP",
      subregionId: region.id,
      timezone: region.candidateCoordinates.timezone,
      referenceDate,
      dates: dates90,
      climateNormals: normals,
      weeklySignals: seasonal.weeklySignals,
      monthlySignals: seasonal.monthlySignals
    });
    assert.equal(plan.counts.available, 74, region.id);
    assert.equal(plan.counts["boundary-gap"] ?? 0, 0, region.id);
  }
});
