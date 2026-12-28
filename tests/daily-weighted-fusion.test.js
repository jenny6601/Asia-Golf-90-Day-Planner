import test from "node:test";
import assert from "node:assert/strict";
import { fuseDailyForecast, fuseDailyForecastSeries } from "../assets/js/daily-weighted-fusion.js";

test("renormalizes weights when a provider has no data for a day", () => {
  const result = fuseDailyForecast({
    visualCrossing: { date: "2026-12-28", temperatureMaxC: 20, precipitationMm: 4 },
    foreca: null,
    xweather: { date: "2026-12-28", temperatureMaxC: 24, precipitationMm: 2 }
  }, { visualCrossing: 2, foreca: 1, xweather: 1 });
  assert.equal(result.metrics.temperatureMaxC.value, 64 / 3);
  assert.equal(result.metrics.temperatureMaxC.sourceCount, 2);
  assert.deepEqual(result.metrics.temperatureMaxC.weights, { visualCrossing: 2 / 3, xweather: 1 / 3 });
  assert.ok(Math.abs(result.metrics.precipitationMm.value - 10 / 3) < 1e-12);
});

test("renormalizes independently for each metric and never treats missing as zero", () => {
  const result = fuseDailyForecast({
    visualCrossing: { date: "2026-12-28", temperatureMaxC: 20, precipitationMm: null },
    foreca: { date: "2026-12-28", temperatureMaxC: null, precipitationMm: 8 },
    wwo: { date: "2026-12-28", temperatureMaxC: 24, precipitationMm: null }
  });
  assert.equal(result.metrics.temperatureMaxC.value, 22);
  assert.equal(result.metrics.temperatureMaxC.sourceCount, 2);
  assert.equal(result.metrics.precipitationMm.value, 8);
  assert.equal(result.metrics.precipitationMm.sourceCount, 1);
});

test("retains a day when only one source is available", () => {
  const result = fuseDailyForecast({
    xweather: { date: "2026-12-28", temperatureMinC: 14 }
  });
  assert.equal(result.metrics.temperatureMinC.value, 14);
  assert.equal(result.metrics.temperatureMinC.sourceCount, 1);
  assert.equal(result.metrics.temperatureMaxC.value, null);
});

test("series includes dates from partial provider coverage and excludes invalid values", () => {
  const result = fuseDailyForecastSeries({
    visualCrossing: [{ date: "2026-12-28", precipitationMm: 0 }],
    foreca: [{ date: "2026-12-29", precipitationMm: 5 }],
    wwo: [{ date: "2026-12-28", precipitationMm: "2" }]
  });
  assert.deepEqual(result.map(day => day.date), ["2026-12-28", "2026-12-29"]);
  assert.equal(result[0].metrics.precipitationMm.value, 0);
  assert.equal(result[0].metrics.precipitationMm.sourceCount, 1);
  assert.equal(result[1].metrics.precipitationMm.value, 5);
});

test("rejects mixed local dates in a single-day fusion call", () => {
  assert.throws(() => fuseDailyForecast({
    visualCrossing: { date: "2026-12-28", temperatureMaxC: 20 },
    foreca: { date: "2026-12-29", temperatureMaxC: 22 }
  }), /same local date/);
});
