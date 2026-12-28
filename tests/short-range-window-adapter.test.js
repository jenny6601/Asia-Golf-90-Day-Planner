import test from "node:test";
import assert from "node:assert/strict";
import { buildNineToFifteenDailyRows } from "../assets/js/short-range-window-adapter.js";

test("builds 09:00-15:00 local daily summaries from VC and Foreca without mixing other hours", () => {
  const hours = (provider, offset = "") => Array.from({ length: 24 }, (_, hour) => ({
    time: "2026-12-01T" + String(hour).padStart(2, "0") + ":00" + offset,
    temperature: provider + hour,
    feelsLike: provider + hour - 1,
    precipitation: hour >= 9 && hour <= 15 ? 0.2 : 9,
    precipitationProbability: hour >= 9 && hour <= 15 ? 40 : 99,
    conditions: hour >= 9 && hour <= 15 ? "cloudy" : "rain"
  }));
  const snapshot = { sources: {
    visualCrossing: { hourly: hours(10) },
    foreca: { hourly: hours(20, "+08:00") }
  } };
  const result = buildNineToFifteenDailyRows(snapshot, "2026-12-01", 1);
  const row = result.rows["2026-12-01"];
  assert.equal(result.coverage.availableDays, 1);
  assert.equal(row.temperatureMinEstimateC, 24);
  assert.equal(row.temperatureMaxEstimateC, 30);
  assert.equal(row.precipitationAmountEstimateMm, 1.4);
  assert.equal(row.rainProbabilityPct, 40);
  assert.equal(row.playWindow.localStart, "09:00");
  assert.equal(row.playWindow.localEnd, "15:00");
  assert.equal(row.playWindow.hourly.length, 14);
  assert.equal(row.sourceCount, 2);
  assert.equal(row.weatherTendency, "cloudy");
});

test("keeps a date unavailable when no 09:00-15:00 provider hours exist", () => {
  const snapshot = { sources: { visualCrossing: { hourly: [
    { time: "2026-12-01T08:00:00", temperature: 20, precipitation: 0, precipitationProbability: 0 }
  ] } } };
  const result = buildNineToFifteenDailyRows(snapshot, "2026-12-01", 1);
  assert.deepEqual(result.rows, {});
  assert.equal(result.coverage.availableDays, 0);
});

test("preserves provider-local dates when timestamps carry UTC offsets", () => {
  const snapshot = { sources: { foreca: { hourly: [
    { time: "2026-12-01T09:00+09:00", temperature: 21, feelsLike: 20, precipitation: 0, precipitationProbability: 10 }
  ] } } };
  const result = buildNineToFifteenDailyRows(snapshot, "2026-12-01", 1);
  assert.equal(result.rows["2026-12-01"].temperatureMinEstimateC, 21);
  assert.equal(result.rows["2026-12-01"].playWindow.hourly[0].time, "2026-12-01T09:00+09:00");
});

test("uses available providers and renormalizes weights independently when one provider is absent", () => {
  const hours = (offset, date = "2026-12-02") => Array.from({ length: 7 }, (_, index) => ({
    time: date + "T" + String(index + 9).padStart(2, "0") + ":00:00",
    temperature: offset + index,
    feelsLike: offset + index - 2,
    precipitation: 1,
    precipitationProbability: offset,
    conditions: "cloudy"
  }));
  const snapshot = { sources: {
    visualCrossing: { hourly: hours(10) },
    xweather: { hourly: hours(30) },
    wwo: { hourly: [] }
  } };
  const result = buildNineToFifteenDailyRows(snapshot, "2026-12-02", 1, {
    visualCrossing: 3,
    xweather: 1,
    wwo: 2
  });
  const row = result.rows["2026-12-02"];
  assert.equal(row.temperatureMinEstimateC, 15);
  assert.equal(row.rainProbabilityPct, 15);
  assert.equal(row.precipitationAmountEstimateMm, 7);
  assert.equal(row.fusion.metrics.temperatureMinC.sourceCount, 2);
  assert.deepEqual(row.fusion.metrics.temperatureMinC.weights, {
    visualCrossing: 0.75,
    xweather: 0.25
  });
  assert.equal(row.fusion.metrics.precipitationMm.sourceCount, 2);
  assert.equal(result.coverage.providerCounts.wwo, 0);
});

test("keeps a valid zero forecast and does not let a missing metric suppress other metrics", () => {
  const snapshot = { sources: {
    visualCrossing: { hourly: Array.from({ length: 7 }, (_, index) => ({
      time: "2026-12-03T" + String(index + 9).padStart(2, "0") + ":00:00",
      temperature: 18 + index,
      feelsLike: null,
      precipitation: 0,
      precipitationProbability: null
    })) },
    foreca: { hourly: Array.from({ length: 7 }, (_, index) => ({
      time: "2026-12-03T" + String(index + 9).padStart(2, "0") + ":00:00",
      temperature: null,
      feelsLike: null,
      precipitation: null,
      precipitationProbability: 70
    })) }
  } };
  const row = buildNineToFifteenDailyRows(snapshot, "2026-12-03", 1).rows["2026-12-03"];
  assert.equal(row.precipitationAmountEstimateMm, 0);
  assert.equal(row.rainProbabilityPct, 70);
  assert.equal(row.temperatureMinEstimateC, 18);
  assert.equal(row.fusion.metrics.precipitationMm.sourceCount, 1);
  assert.equal(row.fusion.metrics.precipitationProbabilityPct.sourceCount, 1);
});
