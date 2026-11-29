import test from "node:test";
import assert from "node:assert/strict";
import { buildWeeklySeasonalOutlook } from "../assets/js/weekly-seasonal-outlook.js";

const today = "2026-11-28";
const dates = Array.from({length:29}, (_, i) => {
  const d = new Date("2026-12-14T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + i);
  return d.toISOString().slice(0,10);
});
const history = dates.map((date, i) => ({
  date, rainFrequency: 40 + (i % 3), rainMean: 2 + (i % 2),
  highMean: 25, lowMean: 18, sampleDays: { rain: 30, high: 30, low: 30 }
}));
const seasonal = { weekly: {
  time: ["2026-12-14","2026-12-21","2026-12-28","2027-01-04","2027-01-11"],
  precipitation_efi: [0.7,0.1,-0.7,null,0.6],
  precipitation_anomaly: [12,0,-15,null,20],
  precipitation_mean: [8,6,3,null,9],
  temperature_2m_anomaly: [1,null,-1,null,0.5]
}};

test("builds weekly D17-D45 summaries and never emits daily rain probabilities", () => {
  const result = buildWeeklySeasonalOutlook(seasonal, history, today);
  assert.equal(result.length, 5);
  assert.equal(result[0].leadStart, 17);
  assert.equal(result.at(-1).leadEnd, 45);
  assert.equal(result[0].tendency, "偏濕訊號");
  assert.equal(result[2].tendency, "偏乾訊號");
  assert.equal(result[1].tendency, "接近季節基準／訊號不明顯");
  assert.equal(result[0].historical.rainFrequencyPct, 40.9);
  assert.equal(result[0].historical.highMeanC, 25);
  assert.equal("rainProbability" in result[0], false);
  assert.match(result[0].interpretation, /不是逐日天氣預報/);
});

test("missing historical and seasonal values remain null or unavailable", () => {
  const result = buildWeeklySeasonalOutlook({weekly:{
    time:["2026-12-14"], precipitation_efi:[null], precipitation_anomaly:[null]
  }}, [], today);
  assert.equal(result.length, 1);
  assert.equal(result[0].historical.rainFrequencyPct, null);
  assert.equal(result[0].tendency, "季節訊號不足");
  assert.equal(result[0].coverage.historicalRainPct, 0);
});

test("does not include periods outside D17-D45", () => {
  const result = buildWeeklySeasonalOutlook({weekly:{
    time:["2026-11-30","2026-12-07","2026-12-14","2027-01-18"],
    precipitation_efi:[0,0,0,0]
  }}, history, today);
  assert.ok(result.every(row => row.leadStart >= 17 && row.leadEnd <= 45));
});

test("rejects invalid local date", () => {
  assert.throws(() => buildWeeklySeasonalOutlook(seasonal, history, "2026-02-30"), /today/);
});
