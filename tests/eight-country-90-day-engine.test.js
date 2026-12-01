import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildEightCountry90DayForecast } from "../assets/js/eight-country-90-day-engine.js";

const registry = JSON.parse(readFileSync(new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"));
const normals = JSON.parse(readFileSync(new URL("../public/data/long-range/era5-1991-2020-normals.json", import.meta.url), "utf8"));
const referenceDate = "2026-12-01";
const addDays = (date, offset) => {
  const value = new Date(date + "T12:00:00Z");
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
};
const dates = Array.from({ length: 90 }, (_, index) => addDays(referenceDate, index));
const monthKeys = [...new Set(dates.slice(41).map(date => date.slice(0, 7)))];
const seasonal = registry.countries.flatMap(country => country.subregions.map(region => ({
  region: { id: region.id },
  status: "complete",
  weeklySignals: [{
    validFrom: dates[16], validTo: dates[40],
    temperatureAnomalyC: 0.8, precipitationEfi: 0.7,
    modelFamily: "ECMWF-EC46"
  }],
  monthlySignals: monthKeys.map(month => ({
    month, temperatureAnomalyC: -0.4, precipitationEfi: -0.2,
    modelFamily: "ECMWF-SEAS5"
  }))
})));

test("assembles 7,110 dated rows for 79 active regions, excludes Yaeyama and bridges D42-D45", () => {
  const result = buildEightCountry90DayForecast({
    regionRegistry: registry,
    referenceDate,
    climateNormalsDataset: normals,
    seasonalEvidenceByRegion: seasonal
  });
  assert.equal(result.regionCount, 79);
  assert.equal(result.expectedDailyRecords, 7110);
  assert.ok(!result.regionPlans.some(region => region.regionId === "JP-OKI-YAEYAMA"));
  assert.ok(result.regionPlans.some(region => region.regionId === "JP-OKI-OUTER-ISLANDS"));
  const miyakoPlan = result.regionPlans.find(region => region.regionId === "JP-OKI-OUTER-ISLANDS");
  assert.equal(miyakoPlan.climateNormalError, null);
  assert.equal(miyakoPlan.climateNormalSourceRegionId, "JP-OKI-OUTER-ISLANDS");
  
  assert.equal(result.regionPlans.length, 79);
  assert.equal(result.counts["boundary-gap"] ?? 0, 0);
  assert.equal(result.counts.available, 5846);
  assert.equal(result.counts.unavailable, 1264);
  for (const region of result.regionPlans) {
    const rows = region.plan.records;
    assert.equal(rows.length, 90, region.regionId);
    assert.deepEqual(rows.map(row => row.dateLocal), dates, region.regionId);
    assert.ok(rows.slice(16, 41).every(row =>
      row.horizonBand === "D17-D41" && row.status === "available" &&
      row.dailyWeatherPattern?.version === 1 && row.dailyWeatherPattern.analogSequenceUsed === false), region.regionId);
    assert.ok(rows.slice(41, 45).every((row, index) =>
      row.horizonBand === "D42-D45-BRIDGE" && row.status === "available" &&
      row.weather.temperatureMaxEstimateC !== null &&
      row.policy.transitionBlendWeights.weekly === [1, 0.75, 0.5, 0.25][index] &&
      row.policy.transitionBlendWeights.monthly === [0, 0.25, 0.5, 0.75][index]), region.regionId);
    assert.ok(rows.slice(45).every(row =>
      row.horizonBand === "D46-D90" && row.status === "available" &&
      row.dailyWeatherPattern?.version === 1), region.regionId);
    assert.ok(rows.slice(0, 16).every(row => row.dailyWeatherPattern === null), region.regionId);
  }
  assert.equal(result.policy.era5LandUsed, false);
  assert.equal(result.policy.seas5HindcastUsed, false);
  assert.equal(result.policy.productionEnabled, false);
});

test("uses region-specific local reference dates and the supplied D01-D16 feed", () => {
  const firstRegion = registry.countries[0].subregions[0];
  const localReferenceDate = addDays(referenceDate, 1);
  const shortRows = Object.fromEntries(Array.from({ length: 16 }, (_, index) => {
    const date = addDays(localReferenceDate, index);
    return [date, { temperature_2m_max: 22, temperature_2m_min: 16, precipitation_sum: 0 }];
  }));
  const result = buildEightCountry90DayForecast({
    regionRegistry: registry,
    referenceDate,
    referenceDateByRegion: { [firstRegion.id]: localReferenceDate },
    climateNormalsDataset: normals,
    shortRangeDailyByRegion: { [firstRegion.id]: shortRows },
    seasonalEvidenceByRegion: seasonal
  });
  const region = result.regionPlans.find(row => row.regionId === firstRegion.id);
  assert.equal(region.localReferenceDate, localReferenceDate);
  assert.equal(region.plan.records[0].dateLocal, localReferenceDate);
  assert.equal(region.plan.records[0].leadDay, 1);
  assert.equal(region.plan.records[0].status, "available");
  assert.equal(region.plan.records[0].recordNature, "operational-forecast");
});

test("rejects a registry that does not contain the fixed eight-country / 80-region scope", () => {
  assert.throws(() => buildEightCountry90DayForecast({
    regionRegistry: { countries: registry.countries.slice(0, 7) },
    referenceDate,
    climateNormalsDataset: normals
  }), /exactly the fixed eight countries/);
});
