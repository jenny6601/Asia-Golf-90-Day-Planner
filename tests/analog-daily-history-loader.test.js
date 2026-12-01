import test from "node:test";
import assert from "node:assert/strict";
import { getCompletedAnalogRegionIds, validateRegionalAnalogArchive } from "../assets/js/analog-daily-history-loader.js";

const regions = Array.from({ length: 79 }, (_, index) => ({ id: `R-${String(index + 1).padStart(2, "0")}` }));
const manifest = {
  recordType: "asia-eight-country-daily-analog-history-manifest",
  provider: "Open-Meteo Historical Weather API",
  model: "ERA5 reanalysis",
  referencePeriod: "1991-2020",
  expectedRegions: 79,
  expectedDaysPerRegion: 10958,
  completedRegionIds: regions.slice(0, 20).map(row => row.id),
  status: "in-progress"
};
const archive = regionId => ({
  recordType: "regional-daily-analog-history",
  regionId,
  source: { provider: "Open-Meteo Historical Weather API", model: "ERA5 reanalysis", referencePeriod: "1991-2020" },
  daily: {
    time: Array(10958).fill("1991-01-01"),
    precipitationMm: Array(10958).fill(0),
    temperatureMinC: Array(10958).fill(10),
    temperatureMaxC: Array(10958).fill(20)
  }
});

test("accepts a valid partial 20-of-79 archive manifest without disabling completed regions", () => {
  const completed = getCompletedAnalogRegionIds(manifest, regions);
  assert.equal(completed.size, 20);
  assert.equal(completed.has("R-01"), true);
  assert.equal(completed.has("R-21"), false);
});

test("validates region identity and complete daily field coverage", () => {
  assert.equal(validateRegionalAnalogArchive(archive("R-01"), "R-01").daily.time.length, 10958);
  assert.throws(() => validateRegionalAnalogArchive(archive("R-02"), "R-01"), /Invalid daily analog history archive/);
  const incomplete = archive("R-01");
  incomplete.daily.temperatureMaxC.pop();
  assert.throws(() => validateRegionalAnalogArchive(incomplete, "R-01"), /Invalid daily analog history archive/);
});

test("fails closed on duplicate, unknown, or falsely complete manifest entries", () => {
  assert.throws(() => getCompletedAnalogRegionIds({ ...manifest, completedRegionIds: ["R-01", "R-01"] }, regions), /Duplicate/);
  assert.throws(() => getCompletedAnalogRegionIds({ ...manifest, completedRegionIds: ["UNKNOWN"] }, regions), /Unexpected/);
  assert.throws(() => getCompletedAnalogRegionIds({ ...manifest, status: "complete" }, regions), /before all 79/);
});
