import test from "node:test";
import assert from "node:assert/strict";
import { applyAnalogDailySequence } from "../assets/js/analog-daily-sequence-engine.js";

const start = "2027-06-01";
const forecast = Array.from({ length: 7 }, (_, index) => ({
  dateLocal: new Date(Date.parse(start + "T12:00:00Z") + index * 86400000).toISOString().slice(0, 10),
  leadDay: 17 + index,
  horizonBand: "D17-D41",
  evidence: {
    weeklySignal: {
      temperatureAnomalyC: 0,
      wetDayFrequencyAnomalyPp: 0
    }
  },
  dailyWeatherPattern: { version: 1, analogSequenceUsed: false }
}));

const history = Array.from({ length: 12 }, (_, yearIndex) => {
  const year = 2000 + yearIndex;
  return Array.from({ length: 7 }, (_, index) => ({
    date: `${year}-06-${String(index + 1).padStart(2, "0")}`,
    precipitationMm: index >= 3 && index <= 4 ? 4 + yearIndex * 0.1 : 0,
    wetDay: index >= 3 && index <= 4,
    temperatureMinC: 18 + yearIndex * 0.05 + index * 0.1,
    temperatureMaxC: 26 + yearIndex * 0.05 + index * 0.1
  }));
}).flat();

test("selects whole historical weekly sequences and produces date-varying analog estimates", () => {
  const result = applyAnalogDailySequence(forecast, history);
  assert.equal(result.length, 7);
  assert.ok(result.every(row => row.dailyWeatherPattern.analogSequenceUsed === true));
  assert.ok(result.every(row => row.dailyWeatherPattern.analogSequenceCount >= 5));
  assert.equal(result[0].dailyWeatherPattern.analogWetDayProbabilityPct, 0);
  assert.equal(result[3].dailyWeatherPattern.analogWetDayProbabilityPct, 100);
  assert.equal(result[4].dailyWeatherPattern.analogWetDayProbabilityPct, 100);
  assert.equal(result[6].dailyWeatherPattern.analogWetDayProbabilityPct, 0);
  assert.ok(result[3].dailyWeatherPattern.analogPrecipitationMedianMm >= 4 &&
    result[3].dailyWeatherPattern.analogPrecipitationMedianMm <= 5);
  assert.equal(result[3].weather, undefined);
});

test("does not invent analog estimates when historical sequence coverage is insufficient", () => {
  const result = applyAnalogDailySequence(forecast, history.slice(0, 7));
  assert.ok(result.every(row =>
    row.dailyWeatherPattern.analogSequenceUsed === false &&
    row.dailyWeatherPattern.analogSequenceStatus === "insufficient-analog-years"));
});

test("fails closed when no signal-conditioned historical daily data exists", () => {
  const result = applyAnalogDailySequence(forecast, []);
  assert.ok(result.every(row =>
    row.dailyWeatherPattern.analogSequenceUsed === false &&
    row.dailyWeatherPattern.analogSequenceStatus === "no-historical-daily-sequence-data"));
});

test("rejects malformed arguments", () => {
  assert.throws(() => applyAnalogDailySequence(null, history), /records must be an array/);
  assert.throws(() => applyAnalogDailySequence(forecast, null), /historicalDailyRecords must be an array/);
});

test("accepts the compact 30-year regional archive schema without materializing source files", () => {
  const archive = {
    schemaVersion: 1,
    recordType: "regional-daily-analog-history",
    regionId: "TEST-REGION",
    source: {
      provider: "Open-Meteo Historical Weather API",
      model: "ERA5 reanalysis",
      referencePeriod: "1991-2020"
    },
    daily: {
      time: history.map(row => row.date),
      precipitationMm: history.map(row => row.precipitationMm),
      temperatureMinC: history.map(row => row.temperatureMinC),
      temperatureMaxC: history.map(row => row.temperatureMaxC)
    }
  };
  const result = applyAnalogDailySequence(forecast, archive);
  assert.ok(result.every(row => row.dailyWeatherPattern.analogSequenceUsed === true));
  assert.ok(result.every(row => row.dailyWeatherPattern.analogSequenceStatus === "estimated"));
  assert.equal(result[3].dailyWeatherPattern.analogWetDayProbabilityPct, 100);
});


test("derives rain-after-clear and temperature transitions from whole-sequence analogs", () => {
  const sequenceForecast = forecast.map((row, index) => ({
    ...row,
    dateLocal: new Date(Date.parse(start + "T12:00:00Z") + index * 86400000).toISOString().slice(0, 10)
  }));
  const sequenceHistory = Array.from({ length: 12 }, (_, yearIndex) => {
    const year = 2000 + yearIndex;
    return Array.from({ length: 7 }, (_, index) => ({
      date: `${year}-06-${String(index + 1).padStart(2, "0")}`,
      precipitationMm: index >= 2 && index <= 3 ? 5 : 0,
      wetDay: index >= 2 && index <= 3,
      temperatureMinC: 17 + index * 1.2,
      temperatureMaxC: 25 + index * 1.2
    }));
  }).flat();
  const result = applyAnalogDailySequence(sequenceForecast, sequenceHistory);
  assert.equal(result[2].dailyWeatherPattern.analogWeatherType, "偏濕／降雨日傾向");
  assert.equal(result[4].dailyWeatherPattern.analogWeatherType, "雨後轉晴傾向");
  assert.equal(result[4].dailyWeatherPattern.analogWetDayProbabilityIsNotOperationalDailyForecastProbability, true);
  assert.equal(result[4].dailyWeatherPattern.analogWetDayFrequencyPct,
    result[4].dailyWeatherPattern.analogWetDayProbabilityPct);
  assert.equal(result[3].dailyWeatherPattern.temperatureTransition, "轉暖傾向");
  assert.equal(result[4].dailyWeatherPattern.temperatureTransition, "轉暖傾向");
});
