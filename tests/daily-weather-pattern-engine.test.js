import test from "node:test";
import assert from "node:assert/strict";
import { buildRegionalDailyWeatherPatterns } from "../assets/js/daily-weather-pattern-engine.js";

const rows = [20, 20, 20, 60, 80, 80, 80].map((wet, index) => ({
  leadDay: 17 + index,
  dateLocal: `2027-01-${String(index + 1).padStart(2, "0")}`,
  confidenceByVariable: { wetDayFrequency: "very-low" },
  weather: {
    wetDayFrequencyEstimatePct: wet,
    precipitationAmountEstimateMm: null,
    rainProbabilityPct: null,
    temperatureMinEstimateC: 15 + index * 0.1,
    temperatureMaxEstimateC: 23 + index * 0.1
  }
}));

test("uses same-calendar-day climate normals as the primary comparison baseline", () => {
  const result = buildRegionalDailyWeatherPatterns([
    {
      leadDay: 17, dateLocal: "2027-01-01",
      weather: { wetDayFrequencyEstimatePct: 55, temperatureMinEstimateC: 17, temperatureMaxEstimateC: 25 },
      evidence: { climateNormal: { wetDayFrequencyPct: 35, lowMeanC: 15, highMeanC: 23 } }
    },
    {
      leadDay: 18, dateLocal: "2027-01-02",
      weather: { wetDayFrequencyEstimatePct: 40, temperatureMinEstimateC: 13, temperatureMaxEstimateC: 21 },
      evidence: { climateNormal: { wetDayFrequencyPct: 45, lowMeanC: 15, highMeanC: 23 } }
    }
  ]);
  assert.equal(result[0].dailyWeatherPattern.method, "forecast-estimate-versus-same-calendar-day-1991-2020-normal");
  assert.equal(result[0].dailyWeatherPattern.wetDayFrequencyAnomalyPp, 20);
  assert.equal(result[0].dailyWeatherPattern.wetnessClass, "above-seasonal-background");
  assert.equal(result[0].dailyWeatherPattern.temperatureAnomalyC, 2);
  assert.equal(result[0].dailyWeatherPattern.temperatureClass, "above-seasonal-background");
  assert.equal(result[1].dailyWeatherPattern.wetDayFrequencyAnomalyPp, -5);
  assert.equal(result[1].dailyWeatherPattern.wetnessClass, "below-seasonal-background");
  assert.equal(result[1].dailyWeatherPattern.temperatureClass, "below-seasonal-background");
});

test("retains a transparent same-month fallback only when daily normal evidence is absent", () => {
  const result = buildRegionalDailyWeatherPatterns(rows);
  assert.equal(result[0].dailyWeatherPattern.method, "same-month-forecast-median-fallback");
  assert.equal(result[0].dailyWeatherPattern.wetnessClass, "below-seasonal-background");
  assert.equal(result[3].dailyWeatherPattern.wetnessClass, "near-seasonal-background");
  assert.equal(result[6].dailyWeatherPattern.wetnessClass, "above-seasonal-background");
  assert.equal(result[6].dailyWeatherPattern.wetDayFrequencyIsNotDailyRainProbability, true);
  assert.equal(result[6].weather.rainProbabilityPct, null);
  assert.equal(result[6].weather.precipitationAmountEstimateMm, null);
});

test("identifies persistent multi-day wet and dry background runs without inventing daily events", () => {
  const result = buildRegionalDailyWeatherPatterns(rows);
  assert.ok(result.slice(0, 3).every(row =>
    row.dailyWeatherPattern.sequenceState === "persistent-drier-background" &&
    row.dailyWeatherPattern.consecutiveDaysInPattern === 3));
  assert.ok(result.slice(4, 7).every(row =>
    row.dailyWeatherPattern.sequenceState === "persistent-wetter-background" &&
    row.dailyWeatherPattern.consecutiveDaysInPattern === 3));
  assert.ok(result.every(row => row.dailyWeatherPattern.analogSequenceUsed === false));
  assert.ok(result.every(row => row.dailyWeatherPattern.dailyRainfallAmountGenerated === false));
  assert.ok(result.every(row => row.dailyWeatherPattern.dailyRainProbabilityGenerated === false));
});

test("leaves D01-D16 and unavailable long-range inputs without a fabricated pattern", () => {
  const result = buildRegionalDailyWeatherPatterns([
    { leadDay: 1, dateLocal: "2027-01-01", weather: { wetDayFrequencyEstimatePct: 50 } },
    { leadDay: 17, dateLocal: "2027-01-02", weather: {} }
  ]);
  assert.equal(result[0].dailyWeatherPattern, null);
  assert.equal(result[1].dailyWeatherPattern.wetnessClass, "insufficient-evidence");
  assert.equal(result[1].dailyWeatherPattern.temperatureClass, "insufficient-evidence");
});

test("rejects a non-array input", () => {
  assert.throws(() => buildRegionalDailyWeatherPatterns(null), /records must be an array/);
});
