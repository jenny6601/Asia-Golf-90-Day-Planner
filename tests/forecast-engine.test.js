import test from "node:test";
import assert from "node:assert/strict";
import { buildForecastPlan, FORECAST_COUNTRIES } from "../assets/js/forecast-engine.js";

const base = {
  countryCode: "JP",
  subregionId: "JP-OKI-NORTH",
  timezone: "Asia/Tokyo",
  representativePointId: "JP-OKI-NORTH-REP",
  referenceDate: "2026-12-01"
};
const climate = date => ({ date, sampleYears: 30, rainMean: 2.1, highMean: 22, lowMean: 16,
  highMeanC: 22, lowMeanC: 16, wetDayFrequencyPct: 40, highStdC: 2, lowStdC: 1.5 });
const estimate = date => ({
  date, rainEstimate: 2.4, highEstimate: 23, lowEstimate: 17,
  feelsLikeMinEstimateC: 16, feelsLikeMaxEstimateC: 22,
  weather: "晴時多雲", confidenceByVariable: { precipitation: "low", temperature: "low" },
  uncertainty: { precipitationRangeMm: [0, 8] }
});
const weekly = [{ validFrom: "2026-12-15", validTo: "2027-01-14", temperatureAnomalyC: 0.4 }];
const monthly = [{ month: "2027-01", temperatureAnomalyC: 0.5 }];

test("exports the fixed eight-country scope", () => {
  assert.deepEqual(FORECAST_COUNTRIES, ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"]);
});

test("D01-D16 uses only operational daily forecast records", () => {
  const row = buildForecastPlan({
    ...base, dates: ["2026-12-16"],
    shortRangeDaily: { "2026-12-16": { precipitation_sum: 1.2, precipitation_probability_max: 35, temperature_2m_min: 14, temperature_2m_max: 21, weather_code: 2 } },
    dailyEstimates: { "2026-12-16": estimate("2026-12-16") },
    weeklySignals: weekly, monthlySignals: monthly
  }).records[0];
  assert.equal(row.horizonBand, "D01-D16");
  assert.equal(row.recordNature, "operational-forecast");
  assert.equal(row.weather.precipitationAmountEstimateMm, 1.2);
  assert.equal(row.weather.wetDayFrequencyEstimatePct, null);
  assert.equal(row.evidence.dailyEstimate, null);
});

test("normalizes positive snowfall amounts into canonical daily weather", () => {
  const row = buildForecastPlan({
    ...base, dates: ["2026-12-16"],
    shortRangeDaily: { "2026-12-16": { precipitation_sum: 0, temperature_2m_min: 3, temperature_2m_max: 8, snowfall_sum: 0.4 } },
    dailyEstimates: { "2026-12-16": estimate("2026-12-16") },
    weeklySignals: weekly
  }).records[0];
  assert.equal(row.weather.snowfallEstimateMm, 0.4);
});

test("D17 and D18 are included in the weekly extended-range band", () => {
  const result = buildForecastPlan({
    ...base,
    dates: ["2026-12-17", "2026-12-18"],
    dailyEstimates: ["2026-12-17", "2026-12-18"].map(estimate),
    weeklySignals: weekly,
    climateNormals: ["2026-12-17", "2026-12-18"].map(climate)
  });
  assert.deepEqual(result.records.map(x => x.leadDay), [17, 18]);
  assert.ok(result.records.every(x => x.horizonBand === "D17-D41"));
  assert.ok(result.records.every(x => x.status === "available"));
  assert.ok(result.records.every(x => x.weather.precipitationAmountEstimateMm === null));
});

test("D41 to D46 uses a weighted EC46-to-SEAS5 transition without a four-day gap", () => {
  const dates = ["2027-01-10","2027-01-11","2027-01-12","2027-01-13","2027-01-14","2027-01-15"];
  const result = buildForecastPlan({
    ...base, dates, weeklySignals: weekly,
    monthlySignals: monthly, climateNormals: dates.map(climate)
  });
  assert.equal(result.records[0].leadDay, 41);
  assert.equal(result.records[0].horizonBand, "D17-D41");
  assert.ok(result.records[0].evidence.weeklySignal);
  const expected = [[1,0],[0.75,0.25],[0.5,0.5],[0.25,0.75]];
  for (const [index, row] of result.records.slice(1,5).entries()) {
    assert.equal(row.horizonBand, "D42-D45-BRIDGE");
    assert.equal(row.status, "available");
    assert.ok(row.evidence.bridgeSignal);
    assert.equal(row.evidence.bridgeSignal.blendWeights.weekly, expected[index][0]);
    assert.equal(row.evidence.bridgeSignal.blendWeights.monthly, expected[index][1]);
    assert.equal(row.policy.dailyRainProbabilityPct, null);
    assert.equal(row.weather.precipitationAmountEstimateMm, null);
  }
  assert.equal(result.records[5].leadDay, 46);
  assert.equal(result.records[5].horizonBand, "D46-D90");
  assert.equal(result.records[5].evidence.weeklySignal, null);
  assert.ok(result.records[5].evidence.monthlySignal);
});
test("D90 is included and D91 is explicitly out of range", () => {
  const result = buildForecastPlan({
    ...base, dates: ["2027-02-28", "2027-03-01"]
  });
  assert.equal(result.records[0].leadDay, 90);
  assert.equal(result.records[0].horizonBand, "D46-D90");
  assert.equal(result.records[1].leadDay, 91);
  assert.equal(result.records[1].status, "out-of-range");
});

test("EC46 precipitation EFI alone is recognized as a qualitative signal", () => {
  const row = buildForecastPlan({
    ...base, dates: ["2026-12-17"], climateNormals: [climate("2026-12-17")],
    weeklySignals: [{ validFrom: "2026-12-15", validTo: "2027-01-10", precipitationEfi: 0.7 }]
  }).records[0];
  assert.equal(row.status, "available");
  assert.equal(row.weather.precipitationTendency, "偏濕");
  assert.equal(row.weather.precipitationAmountEstimateMm, null);
  assert.equal(row.policy.dailyRainProbabilityPct, null);
});

test("weekly or monthly aggregate alone never becomes a fabricated daily forecast", () => {
  const weeklyOnly = buildForecastPlan({
    ...base, dates: ["2026-12-17"], weeklySignals: weekly
  }).records[0];
  assert.equal(weeklyOnly.status, "unavailable");
  assert.equal(weeklyOnly.weather.precipitationAmountEstimateMm, null);
  assert.ok(weeklyOnly.missingInputs.includes("daily-estimate"));
  assert.ok(weeklyOnly.missingInputs.includes("regional-daily-climate-prior"));

  const monthlyOnly = buildForecastPlan({
    ...base, dates: ["2027-01-15"], monthlySignals: monthly
  }).records[0];
  assert.equal(monthlyOnly.status, "unavailable");
  assert.equal(monthlyOnly.weather.temperatureMaxEstimateC, null);
});

test("long-range wet-day frequency is never exposed as daily rain probability", () => {
  const row = buildForecastPlan({
    ...base, dates: ["2026-12-17"],
    dailyEstimates: [{ ...estimate("2026-12-17"), rainChanceEstimate: 52 }],
    weeklySignals: weekly, climateNormals: [climate("2026-12-17")]
  }).records[0];
  assert.equal(row.weather.wetDayFrequencyEstimatePct, 52);
  assert.equal(row.weather.precipitationAmountEstimateMm, null);
  assert.equal(row.weather.precipitationRangeMm, null);
  assert.equal(row.policy.dailyRainProbabilityPct, null);
  assert.equal(row.policy.wetDayFrequencyIsNotDailyRainProbability, true);
});

test("all eight countries share the same canonical output contract", () => {
  for (const countryCode of FORECAST_COUNTRIES) {
    const row = buildForecastPlan({
      ...base, countryCode, subregionId: countryCode + "-TEST",
      dates: ["2026-12-17"], dailyEstimates: [estimate("2026-12-17")],
      weeklySignals: weekly, climateNormals: [climate("2026-12-17")]
    }).records[0];
    assert.equal(row.geography.countryCode, countryCode);
    assert.equal(row.recordType, "asia-golf-regional-daily-forecast");
    assert.equal(row.recordNature, "estimated-daily-outlook");
  }
});

test("rejects invalid geography, invalid dates and non-monotonic date lists", () => {
  assert.throws(() => buildForecastPlan({ ...base, countryCode: "TW", dates: ["2026-12-17"] }), /unsupported countryCode/);
  assert.throws(() => buildForecastPlan({ ...base, dates: ["2026-02-30"] }), /valid local dates/);
  assert.throws(() => buildForecastPlan({ ...base, dates: ["2026-12-18", "2026-12-17"] }), /strictly increasing/);
});


test("un-normalized anomaly fields are not accepted as forecast signals", () => {
  const row = buildForecastPlan({
    ...base,
    dates: ["2026-12-17"],
    climateNormals: [{ date: "2026-12-17", highMeanC: 22, lowMeanC: 16, wetDayFrequencyPct: 40 }],
    weeklySignals: [{
      validFrom: "2026-12-17", validTo: "2026-12-17",
      temperatureAnomaly: 2,
      precipitationAnomaly: 12
    }]
  }).records[0];
  assert.equal(row.status, "partial");
  assert.equal(row.weather.temperatureMaxEstimateC, 22);
  assert.ok(row.missingInputs.includes("weekly-forecast-signal"));
  assert.equal(row.confidenceByVariable.temperature, "very-low");
});

test("D01-D16 preserves the 09:00-15:00 source window and rain probability", () => {
  const playWindow = { localStart: "09:00", localEnd: "15:00", hourly: [
    { time: "2026-12-01T09:00", temperatureC: 21, precipitationMm: 0 }
  ] };
  const row = buildForecastPlan({
    ...base,
    dates: ["2026-12-01"],
    shortRangeDaily: {
      "2026-12-01": {
        temperatureMinEstimateC: 21,
        temperatureMaxEstimateC: 25,
        precipitationAmountEstimateMm: 0.4,
        rainProbabilityPct: 35,
        playWindow
      }
    }
  }).records[0];
  assert.equal(row.weather.rainProbabilityPct, 35);
  assert.deepEqual(row.weather.playWindow, playWindow);
  assert.equal(row.weather.wetDayFrequencyEstimatePct, null);
});

test("missing D42-D45 transition evidence degrades to unavailable instead of aborting the regional build", () => {
  const row = buildForecastPlan({
    ...base,
    dates: ["2027-01-11"],
    climateNormals: [climate("2027-01-11")],
    weeklySignals: [],
    monthlySignals: []
  }).records[0];
  assert.equal(row.leadDay, 42);
  assert.equal(row.horizonBand, "D42-D45-BRIDGE");
  assert.equal(row.status, "unavailable");
  assert.equal(row.weather.temperatureMaxEstimateC, null);
  assert.ok(row.missingInputs.includes("daily-estimate"));
  assert.ok(row.missingInputs.includes("weekly-monthly-transition-signals"));
});

test("D41 remains explicitly partial when the provider returns a dated weekly row with no usable numeric signal", () => {
  const date = "2027-01-10";
  const row = buildForecastPlan({
    ...base,
    dates: [date],
    climateNormals: [climate(date)],
    weeklySignals: [{
      validFrom: "2027-01-04",
      validTo: "2027-01-10",
      temperatureAnomalyC: null,
      wetDayFrequencyAnomalyPp: null,
      precipitationEfi: null
    }]
  }).records[0];

  assert.equal(row.leadDay, 41);
  assert.equal(row.horizonBand, "D17-D41");
  assert.equal(row.status, "partial");
  assert.equal(row.dailyEstimateOrigin, "regional-daily-estimator-v1");
  assert.ok(row.missingInputs.includes("weekly-forecast-signal"));
  assert.equal(row.weather.rainProbabilityPct, null);
  assert.equal(row.policy.dailyRainProbabilityPct, null);
});
