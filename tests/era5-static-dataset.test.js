import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dataset = JSON.parse(readFileSync(new URL("../public/data/long-range/era5-1991-2020-normals.json", import.meta.url), "utf8"));
const registry = JSON.parse(readFileSync(new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"));
const courses = JSON.parse(readFileSync(new URL("../config/global/courses.json", import.meta.url), "utf8"));

const expectedCountries = ["CN", "ID", "JP", "KR", "MY", "SG", "TH", "VN"];
const finiteOrNull = value => value === null || (typeof value === "number" && Number.isFinite(value));

test("published ERA5 baseline contains exactly the eight supported countries and 80 unique regions", () => {
  assert.equal(dataset.schemaVersion, 1);
  assert.equal(dataset.referencePeriod, "1991-2020");
  assert.equal(dataset.regionCount, 80);
  const countries = registry.countries.map(x => x.countryCode).sort();
  assert.deepEqual(countries, expectedCountries);
  const configured = registry.countries.flatMap(country =>
    (country.subregions || []).map(region => ({ countryCode: country.countryCode, region }))
  );
  const regions = Object.values(dataset.regions || {});
  assert.equal(configured.length, 80);
  assert.equal(regions.length, 80);
  assert.equal(new Set(regions.map(x => x.id)).size, 80);
  assert.deepEqual(regions.map(x => x.id).sort(), configured.map(x => x.region.id).sort());
});

test("every published region has 365 ordered daily normals with valid sample counts and metrics", () => {
  const courseIds = new Set(courses.map(course => course.id));
  for (const country of registry.countries) {
    for (const config of country.subregions || []) {
      assert.ok(courseIds.has(config.representativeCourseId), `missing representative course: ${config.region.id}`);
      const region = dataset.regions[config.region.id];
      assert.ok(region, `missing ERA5 region: ${config.region.id}`);
      assert.equal(region.countryCode, country.countryCode);
      assert.equal(region.status, "complete");
      assert.equal(region.daily.length, 365);
      for (let i = 0; i < 365; i++) {
        const day = region.daily[i];
        assert.equal(day.dayOfYear, i + 1, `${region.id} day ${i + 1}`);
        for (const key of ["rainFrequency", "rainMean", "rainP10", "rainP50", "rainP90", "highMean", "lowMean", "highP90", "lowP10"]) {
          assert.ok(finiteOrNull(day[key]), `${region.id} day ${i + 1} invalid ${key}`);
        }
        for (const key of ["rain", "high", "low"]) {
          assert.ok(Number.isInteger(day.sampleDays?.[key]) && day.sampleDays[key] >= 1 && day.sampleDays[key] <= 930,
            `${region.id} day ${i + 1} invalid sampleDays.${key}`);
        }
        assert.ok(Number.isInteger(day.rainSampleYears) && day.rainSampleYears >= 1 && day.rainSampleYears <= 30);
        assert.ok(Number.isInteger(day.temperatureSampleYears) && day.temperatureSampleYears >= 1 && day.temperatureSampleYears <= 30);
      }
    }
  }
});

test("Okinawa remains represented by five separate subregions", () => {
  const ids = registry.countries.find(x => x.countryCode === "JP").subregions.map(x => x.id);
  for (const id of [
    "JP-OKI-MAIN-NORTH",
    "JP-OKI-MAIN-CENTRAL",
    "JP-OKI-MAIN-SOUTH",
    "JP-OKI-OUTER-ISLANDS",
    "JP-OKI-YAEYAMA"
  ]) assert.ok(ids.includes(id), `missing Okinawa subregion: ${id}`);
});
