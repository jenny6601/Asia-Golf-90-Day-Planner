import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildForecastPlan, FORECAST_COUNTRIES } from "../assets/js/forecast-engine.js";

const registry = JSON.parse(readFileSync(new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"));
const subregions = registry.countries.flatMap(country =>
  country.subregions.map(region => ({ countryCode: country.countryCode, ...region }))
);
const referenceDate = "2026-12-01";
const addDays = (isoDate, offset) => {
  const date = new Date(isoDate + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};
const dates90 = Array.from({ length: 90 }, (_, index) => addDays(referenceDate, index));

test("registry coverage is exactly 80 unique subregions across the fixed eight countries", () => {
  assert.deepEqual(registry.countries.map(x => x.countryCode).sort(), [...FORECAST_COUNTRIES].sort());
  assert.equal(subregions.length, 80);
  assert.equal(new Set(subregions.map(x => x.id)).size, 80);
  const counts = Object.fromEntries(registry.countries.map(x => [x.countryCode, x.subregions.length]));
  assert.deepEqual(counts, { JP: 37, KR: 6, CN: 7, VN: 6, TH: 7, MY: 8, SG: 1, ID: 8 });
});

test("every registered subregion emits a continuous 90-day record sequence without invented weather", () => {
  for (const region of subregions) {
    const plan = buildForecastPlan({
      countryCode: region.countryCode,
      subregionId: region.id,
      timezone: "Asia/Tokyo",
      referenceDate,
      dates: dates90
    });
    assert.equal(plan.records.length, 90, region.id);
    assert.deepEqual(plan.records.map(x => x.dateLocal), dates90, region.id);
    assert.deepEqual(plan.records.map(x => x.leadDay), Array.from({ length: 90 }, (_, i) => i + 1), region.id);
    assert.equal(plan.status, "unavailable", region.id);
    assert.equal(plan.counts.unavailable, 90, region.id);
    assert.equal(plan.counts["boundary-gap"] ?? 0, 0, region.id);
    assert.ok(plan.records.every(x => x.weather.precipitationAmountEstimateMm === null), region.id);
    assert.ok(plan.records.every(x => x.weather.temperatureMinEstimateC === null), region.id);
    assert.ok(plan.records.every(x => x.weather.temperatureMaxEstimateC === null), region.id);
  }
});

test("all 80 subregions preserve D01-D16, D17-D41, D42-D45 bridge and D46-D90 boundaries", () => {
  for (const region of subregions) {
    const rows = buildForecastPlan({
      countryCode: region.countryCode, subregionId: region.id, timezone: "Asia/Tokyo",
      referenceDate, dates: dates90
    }).records;
    assert.ok(rows.slice(0,16).every(x => x.horizonBand === "D01-D16"), region.id);
    assert.ok(rows.slice(16,41).every(x => x.horizonBand === "D17-D41"), region.id);
    assert.ok(rows.slice(41,45).every(x => x.horizonBand === "D42-D45-BRIDGE" && x.status === "unavailable"), region.id);
    assert.ok(rows.slice(45,90).every(x => x.horizonBand === "D46-D90"), region.id);
  }
});

test("Okinawa remains five separately addressable Japan subregions", () => {
  const okinawa = subregions.filter(region =>
    region.countryCode === "JP" && (region.region === "沖繩" || region.id.startsWith("JP-OKI-"))
  );
  assert.equal(okinawa.length, 5);
  assert.equal(new Set(okinawa.map(x => x.id)).size, 5);
  assert.ok(okinawa.every(x => x.id.startsWith("JP-OKI-")));
});

test("D17-D90 missing evidence remains explicitly unavailable with no daily rain probability", () => {
  for (const region of subregions) {
    const rows = buildForecastPlan({
      countryCode: region.countryCode,
      subregionId: region.id,
      timezone: "Asia/Tokyo",
      referenceDate,
      dates: dates90
    }).records.slice(16);
    assert.ok(rows.slice(0,25).every(x => x.status === "unavailable"), region.id);
    assert.ok(rows.slice(25,29).every(x => x.status === "unavailable" && x.horizonBand === "D42-D45-BRIDGE"), region.id);
    assert.ok(rows.slice(29).every(x => x.status === "unavailable"), region.id);
    assert.ok(rows.every(x => x.policy.dailyRainProbabilityPct === null), region.id);
    assert.ok(rows.filter(x => x.status === "unavailable").every(x => x.missingInputs.includes("daily-estimate")), region.id);
    assert.ok(rows.filter(x => x.status === "unavailable").every(x => x.missingInputs.includes("regional-daily-climate-prior")), region.id);
  }
});


test("all 80 regions generate D17-D41, transition and D46-D90 daily estimates", () => {
  const climateNormals = dates90.map(date => ({
    date, highMeanC: 25, lowMeanC: 18, highStdC: 2, lowStdC: 1.8,
    wetDayFrequencyPct: 42, sampleYears: 20
  }));
  const weeklySignals = [{
    validFrom: dates90[16], validTo: dates90[40],
    temperatureAnomalyC: 1.1, wetDayFrequencyAnomalyPp: 6
  }];
  const monthKeys = [...new Set(dates90.slice(41).map(date => date.slice(0, 7)))];
  const monthlySignals = monthKeys.map(month => ({
    month, temperatureAnomalyC: -0.6, wetDayFrequencyAnomalyPp: -4
  }));

  for (const region of subregions) {
    const plan = buildForecastPlan({
      countryCode: region.countryCode,
      subregionId: region.id,
      timezone: "Asia/Tokyo",
      referenceDate,
      dates: dates90,
      climateNormals,
      weeklySignals,
      monthlySignals
    });
    const longRows = plan.records.slice(16);
    assert.equal(longRows.length, 74, region.id);
    const weeklyRows = longRows.slice(0,25), bridgeRows = longRows.slice(25,29), monthlyRows = longRows.slice(29);
    assert.ok(weeklyRows.every(row => row.status === "available" && row.horizonBand === "D17-D41"), region.id);
    assert.ok(weeklyRows.every(row => row.dailyEstimateOrigin === "regional-daily-estimator-v1"), region.id);
    assert.ok(weeklyRows.every(row => row.weather.temperatureMinEstimateC === 19.1), region.id);
    assert.ok(weeklyRows.every(row => row.weather.temperatureMaxEstimateC === 26.1), region.id);
    assert.ok(bridgeRows.every((row, index) => row.status === "available" && row.horizonBand === "D42-D45-BRIDGE" && row.policy.transitionBlendWeights.weekly === [1,0.75,0.5,0.25][index] && row.policy.transitionBlendWeights.monthly === [0,0.25,0.5,0.75][index]), region.id);
    assert.ok(monthlyRows.every(row => row.status === "available" && row.horizonBand === "D46-D90"), region.id);
    assert.ok(monthlyRows.every(row => row.dailyEstimateOrigin === "regional-daily-estimator-v1"), region.id);
    assert.ok(monthlyRows.every(row => row.weather.temperatureMinEstimateC === 17.4), region.id);
    assert.ok(monthlyRows.every(row => row.weather.temperatureMaxEstimateC === 24.4), region.id);
    assert.ok(longRows.every(row => row.weather.dailyRainProbabilityPct === undefined), region.id);
    assert.ok(longRows.every(row => row.weather.precipitationAmountEstimateMm === null), region.id);
    assert.ok(longRows.every(row => row.policy.dailyRainProbabilityPct === null), region.id);
  }
});

test("baseline-only daily estimates remain partial and cannot borrow the wrong horizon signal", () => {
  const d17 = dates90[16];
  const d46 = dates90[45];
  const climateNormals = [
    { date: d17, highMeanC: 25, lowMeanC: 18, wetDayFrequencyPct: 42 },
    { date: d46, highMeanC: 25, lowMeanC: 18, wetDayFrequencyPct: 42 }
  ];
  const plan = buildForecastPlan({
    countryCode: "JP",
    subregionId: "JP-OKI-MAIN-NORTH",
    timezone: "Asia/Tokyo",
    referenceDate,
    dates: [d17, d46],
    climateNormals,
    weeklySignals: [{
      validFrom: d17, validTo: d17,
      temperatureAnomalyC: 1, wetDayFrequencyAnomalyPp: 5
    }]
  });
  assert.equal(plan.records[0].status, "available");
  assert.equal(plan.records[1].status, "partial");
  assert.ok(plan.records[1].missingInputs.includes("monthly-seasonal-signal"));
  assert.equal(plan.records[1].weather.temperatureMaxEstimateC, 25);
  assert.equal(plan.records[1].weather.precipitationAmountEstimateMm, null);
});
