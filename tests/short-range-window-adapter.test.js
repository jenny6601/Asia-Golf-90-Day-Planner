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
  assert.equal(row.temperatureMinEstimateC, 19.5);
  assert.equal(row.temperatureMaxEstimateC, 25.5);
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
