import test from "node:test";
import assert from "node:assert/strict";
import { buildMonthlySeasonalOutlook } from "../assets/js/monthly-seasonal-outlook.js";

const today = "2026-11-28";
const history = [];
for (let offset = 0; offset < 90; offset++) {
  const d = new Date(today + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + offset);
  history.push({
    date: d.toISOString().slice(0, 10),
    rainFrequency: 35 + (offset % 4),
    rainMean: 2 + (offset % 2),
    highMean: 26,
    lowMean: 19,
    sampleDays: { rain: 30, high: 30, low: 30 }
  });
}
const seasonal = { monthly: {
  time: ["2027-01-01", "2027-02-01", "2027-03-01"],
  precipitation_mean: [120, 45, 80],
  precipitation_anomaly: [25, -12, 0],
  temperature_2m_anomaly: [1.2, -0.5, null],
  cloud_cover_anomaly: [8, -4, null],
  sunshine_duration_anomaly: [-10, 6, null]
}};

test("builds monthly D46-D90 summaries with SEAS5 wet/dry tendency", () => {
  const result = buildMonthlySeasonalOutlook(seasonal, history, today);
  assert.equal(result.length, 2);
  assert.equal(result[0].month, "2027-01");
  assert.equal(result[0].leadStart, 46);
  assert.equal(result[0].tendency, "偏濕訊號");
  assert.equal(result[1].month, "2027-02");
  assert.equal(result[1].leadEnd, 90);
  assert.equal(result[1].tendency, "偏乾訊號");
  assert.equal(result[0].historical.highMeanC, 26);
  assert.equal("rainProbability" in result[0], false);
  assert.match(result[0].interpretation, /不是逐日天氣預報/);
});

test("missing monthly and ERA5 values remain unavailable", () => {
  const result = buildMonthlySeasonalOutlook({monthly:{
    time:["2027-01-01"], precipitation_anomaly:[null], precipitation_mean:[null]
  }}, [], today);
  assert.equal(result.length, 1);
  assert.equal(result[0].tendency, "季節訊號不足");
  assert.equal(result[0].historical.rainFrequencyPct, null);
  assert.equal(result[0].coverage.historicalRainPct, 0);
});

test("does not include months outside D46-D90", () => {
  const result = buildMonthlySeasonalOutlook({monthly:{
    time:["2026-12-01","2027-01-01","2027-02-01","2027-03-01"],
    precipitation_anomaly:[30,1,-1,20]
  }}, history, today);
  assert.ok(result.every(row => row.leadStart >= 46 && row.leadEnd <= 90));
  assert.equal(result.some(row => row.month === "2026-12"), false);
  assert.equal(result.some(row => row.month === "2027-03"), false);
});

test("rejects invalid local date", () => {
  assert.throws(() => buildMonthlySeasonalOutlook(seasonal, history, "2026-02-30"), /today/);
});
