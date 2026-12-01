import test from "node:test";
import assert from "node:assert/strict";
import { buildHistoricalTripWindowBaseline } from "../assets/js/historical-trip-window-baseline.js";

function archive(rain, mins = rain.map(() => 10)) {
  const start = Date.UTC(2024, 0, 1);
  const time = rain.map((_, i) => new Date(start + i * 86400000).toISOString().slice(0, 10));
  return {
    regionId: "TEST-REGION",
    countryCode: "JP",
    source: { model: "ERA5 reanalysis" },
    daily: {
      time, precipitationMm: rain,
      temperatureMinC: mins,
      temperatureMaxC: mins.map(x => x + 8)
    }
  };
}

test("uses day 2-4 as golf days and day 1/5 as travel days", () => {
  const result = buildHistoricalTripWindowBaseline(archive([99, 0, 0, 0, 99]));
  assert.equal(result.months[0].candidateWindows, 1);
  assert.equal(result.months[0].dryThreeDayWindows, 1);
  assert.deepEqual(result.months[0].examples[0].golfDates, [
    "2024-01-02", "2024-01-03", "2024-01-04"
  ]);
  assert.equal(result.months[0].examples[0].arrivalDate, "2024-01-01");
  assert.equal(result.months[0].examples[0].returnDate, "2024-01-05");
});

test("classifies dry, mixed, wet and freeze-affected trip windows separately", () => {
  const dry = buildHistoricalTripWindowBaseline(archive([9, 0, 0, 0, 9]));
  assert.equal(dry.months[0].dryThreeDayWindows, 1);
  const mixed = buildHistoricalTripWindowBaseline(archive([9, 0, 1, 0, 9]));
  assert.equal(mixed.months[0].mixedRainWindows, 1);
  const wet = buildHistoricalTripWindowBaseline(archive([9, 1, 1, 1, 9]));
  assert.equal(wet.months[0].wetThreeDayWindows, 1);
  const freeze = buildHistoricalTripWindowBaseline(archive([9, 0, 0, 0, 9], [10, 10, -1, 10, 10]));
  assert.equal(freeze.months[0].freezeAffectedWindows, 1);
  assert.equal(freeze.months[0].freezeGolfDayCount, 1);
});

test("does not assign a window to a month when golf dates cross month boundary", () => {
  const sample = archive(Array(8).fill(0));
  sample.daily.time = ["2024-01-28","2024-01-29","2024-01-30","2024-01-31","2024-02-01","2024-02-02","2024-02-03","2024-02-04"];
  const result = buildHistoricalTripWindowBaseline(sample);
  assert.equal(result.months.length, 2);
  assert.deepEqual(result.months.map(row => row.regionMonth), ["2024-01", "2024-02"]);
  assert.equal(result.coverage.skippedCrossMonthWindows, 2);
});

test("rejects malformed daily arrays and invalid thresholds", () => {
  assert.throws(() => buildHistoricalTripWindowBaseline({ daily: { time: [] } }), /chronological daily/);
  assert.throws(() => buildHistoricalTripWindowBaseline(archive([0]), { wetDayThresholdMm: -1 }), /thresholds/);
});
