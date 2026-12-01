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
  const result = buildHistoricalTripWindowBaseline(archive(
    [0, 0, 1, 0, 0, 1, 1, 1, 0],
    [10, 10, 10, 10, 10, -1, 10, 10, 10]
  ));
  const january = result.months[0];
  assert.ok(january.dryThreeDayWindows >= 1);
  assert.ok(january.mixedRainWindows >= 1);
  assert.ok(january.freezeAffectedWindows >= 1);
  assert.equal(january.freezeGolfDayCount, 1);
});

test("does not assign a window to a month when golf dates cross month boundary", () => {
  const sample = archive(Array(8).fill(0));
  sample.daily.time = ["2024-01-28","2024-01-29","2024-01-30","2024-01-31","2024-02-01","2024-02-02","2024-02-03","2024-02-04"];
  const result = buildHistoricalTripWindowBaseline(sample);
  assert.equal(result.months.length, 1);
  assert.equal(result.months[0].regionMonth, "2024-02");
  assert.equal(result.coverage.skippedCrossMonthWindows, 3);
});

test("rejects malformed daily arrays and invalid thresholds", () => {
  assert.throws(() => buildHistoricalTripWindowBaseline({ daily: { time: [] } }), /chronological daily/);
  assert.throws(() => buildHistoricalTripWindowBaseline(archive([0]), { wetDayThresholdMm: -1 }), /thresholds/);
});
