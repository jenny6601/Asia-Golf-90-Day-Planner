import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const registry = JSON.parse(readFileSync(new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"));
const normals = JSON.parse(readFileSync(new URL("../public/data/long-range/era5-1991-2020-normals.json", import.meta.url), "utf8"));
const snow = JSON.parse(readFileSync(new URL("../public/data/long-range/era5-1991-2020-snow-normals.json", import.meta.url), "utf8"));
const registered = registry.countries.flatMap(country =>
  country.subregions.map(region => ({ countryCode: country.countryCode, ...region }))
);
const countryCounts = { JP: 37, KR: 6, CN: 7, VN: 6, TH: 7, MY: 8, SG: 1, ID: 8 };

test("stored daily climate baseline has exactly the registered 80 eight-country subregions", () => {
  assert.equal(normals.schemaVersion, 1);
  assert.equal(normals.provider, "Open-Meteo Historical Weather API");
  assert.equal(normals.model, "ERA5 reanalysis");
  assert.equal(normals.referencePeriod, "1991-2020");
  assert.equal(normals.regionCount, 80);
  assert.equal(Object.keys(normals.regions).length, 80);
  assert.deepEqual(Object.fromEntries(registry.countries.map(c => [c.countryCode, c.subregions.length])), countryCounts);
  assert.deepEqual(
    Object.keys(normals.regions).sort(),
    registered.map(x => x.id).sort()
  );
});

test("all 80 regional climate baselines contain 365 ordered complete daily rows", () => {
  for (const region of registered) {
    const row = normals.regions[region.id];
    assert.ok(row, region.id);
    assert.equal(row.id, region.id);
    assert.equal(row.status, "complete", region.id);
    assert.equal(row.daily.length, 365, region.id);
    for (let index = 0; index < 365; index++) {
      const day = row.daily[index];
      assert.equal(day.dayOfYear, index + 1, region.id + " day " + (index + 1));
      for (const key of ["rainFrequency", "rainMean", "rainP10", "rainP50", "rainP90",
        "highMean", "lowMean", "highP90", "lowP10"]) {
        assert.ok(Number.isFinite(day[key]), region.id + " day " + day.dayOfYear + " " + key);
      }
      assert.ok(day.rainFrequency >= 0 && day.rainFrequency <= 100, region.id);
      assert.ok(day.rainMean >= 0 && day.rainP10 >= 0 && day.rainP50 >= 0 && day.rainP90 >= 0, region.id);
      assert.ok(day.highMean >= day.lowMean, region.id);
      assert.equal(day.rainSampleYears, 30, region.id);
      assert.equal(day.temperatureSampleYears, 30, region.id);
      assert.deepEqual(day.sampleDays, { rain: 930, high: 930, low: 930 }, region.id);
    }
    assert.equal(row.latitude, region.candidateCoordinates.latitude, region.id + " latitude");
    assert.equal(row.longitude, region.candidateCoordinates.longitude, region.id + " longitude");
    assert.equal(row.timezone, region.candidateCoordinates.timezone, region.id + " timezone");
  }
});

test("Japan and Korea snow baseline covers exactly their 43 registered regions", () => {
  const jpKr = registered.filter(region => region.countryCode === "JP" || region.countryCode === "KR");
  assert.equal(jpKr.length, 43);
  assert.equal(snow.schemaVersion, 1);
  assert.equal(snow.model, "ERA5 reanalysis");
  assert.equal(snow.referencePeriod, "1991-2020");
  assert.equal(snow.regionCount, 43);
  assert.deepEqual(Object.keys(snow.regions).sort(), jpKr.map(x => x.id).sort());
  for (const region of jpKr) {
    const row = snow.regions[region.id];
    assert.equal(row.status, "complete", region.id);
    assert.equal(row.daily.length, 365, region.id);
    for (let index = 0; index < 365; index++) {
      assert.equal(row.daily[index].dayOfYear, index + 1, region.id);
    }
  }
});

test("Okinawa has five separate daily baselines and remains in the eight-country dataset", () => {
  const okinawa = registered.filter(region => region.id.startsWith("JP-OKI-"));
  assert.equal(okinawa.length, 5);
  for (const region of okinawa) {
    assert.equal(normals.regions[region.id].daily.length, 365, region.id);
  }
});

test("stored normals expose the current uncertainty-field gap rather than inventing standard deviations", () => {
  const allRows = Object.values(normals.regions).flatMap(region => region.daily);
  assert.ok(allRows.every(row => row.highStd === undefined && row.lowStd === undefined));
  assert.ok(allRows.every(row => Number.isFinite(row.highP90) && Number.isFinite(row.lowP10)));
});
