import test from "node:test";
import assert from "node:assert/strict";
import { buildRegionalLongRangeOutlook } from "../assets/js/regional-long-range-outlook.js";

const today = "2026-11-28";
const history = [];
for (let offset = 16; offset < 90; offset++) {
  const d = new Date(today + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + offset);
  history.push({
    date: d.toISOString().slice(0, 10),
    rainFrequency: 42, rainMean: 2.5, highMean: 25, lowMean: 18,
    sampleDays: { rain: 30, high: 30, low: 30 }
  });
}
const seasonal = {
  weekly: {
    time: ["2026-12-14","2026-12-21","2026-12-28","2027-01-04","2027-01-11"],
    precipitation_efi: [0.6,0.2,-0.6,0,0.1],
    precipitation_anomaly: [10,2,-12,0,1],
    precipitation_mean: [8,6,3,5,5],
    temperature_2m_anomaly: [1,0,-1,0,0]
  },
  monthly: {
    time: ["2027-01-01","2027-02-01"],
    precipitation_mean: [110,40],
    precipitation_anomaly: [20,-15],
    temperature_2m_anomaly: [1,-0.5]
  }
};

test("unifies EC46 weekly and SEAS5 monthly horizons with complete D17-D90 coverage", () => {
  const result = buildRegionalLongRangeOutlook(seasonal, history, today);
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.periods[0].horizon, "D17-D45");
  assert.equal(result.periods.at(-1).horizon, "D46-D90");
  assert.equal(result.coverage.expectedDays, 74);
  assert.equal(result.coverage.representedDays, 74);
  assert.equal(result.coverage.missingDays, 0);
  assert.equal(result.coverage.complete, true);
  assert.equal(result.coverage.overlappingDays, 0);
  assert.equal(result.coverage.byHorizon.D17_D45.representedDays, 29);
  assert.equal(result.coverage.byHorizon.D46_D90.representedDays, 45);
  assert.match(result.interpretation, /不是逐日確定性預報/);
});

test("reports missing seasonal periods without fabricating coverage", () => {
  const incomplete = { ...seasonal, monthly: { time:["2027-01-01"], precipitation_anomaly:[8] } };
  const result = buildRegionalLongRangeOutlook(incomplete, history, today);
  assert.equal(result.coverage.complete, false);
  assert.equal(result.coverage.byHorizon.D46_D90.representedDays, 20);
  assert.equal(result.coverage.missingDays, 25);
});

test("rejects invalid local date", () => {
  assert.throws(() => buildRegionalLongRangeOutlook(seasonal, history, "2026-02-30"), /today/);
});
