import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

const html = await fs.readFile("preview/app-data-preview/index.html", "utf8");
const js = await fs.readFile("preview/app-data-preview/preview.js", "utf8");
const dataset = JSON.parse(await fs.readFile("public/data/asia-80-region-monthly-top3-display-policy.json", "utf8"));
const registry = JSON.parse(await fs.readFile("config/global/weather-subregions.json", "utf8"));

test("preview uses the research branch data, registry and shared App facade paths", () => {
  assert.ok(html.length > 0);
  assert.match(html, /preview\\.js/);
  assert.match(js, /\\.\\.\\/\\.\\.\\/assets\\/js\\/monthly-top3-app-integration\\.js/);
  assert.match(js, /\\.\\.\\/\\.\\.\\/config\\/global\\/weather-subregions\\.json/);
  assert.match(js, /\\.\\.\\/\\.\\.\\/public\\/data\\/asia-80-region-monthly-top3-display-policy\\.json/);
  assert.match(js, /url:"\\.\\.\\/\\.\\.\\/public\\/data\\/asia-80-region-monthly-top3-display-policy\\.json"/);
});

test("preview accepts the published actual-count dataset, including empty monthly buckets", () => {
  assert.equal(dataset.totalRegions, 80);
  assert.equal(dataset.monthlyRegionBuckets, 240);
  assert.equal(dataset.totalRecommendations, 534);
  assert.equal(dataset.regions.length, 80);
  assert.ok(dataset.regions.every(region => (region.monthlyRecommendations || []).every(month => month.recommendations.length <= 3)));
  assert.ok(dataset.regions.some(region => (region.monthlyRecommendations || []).some(month => month.recommendations.length === 0)));
});

test("all eight country selectors map to the 80 registered subregions", () => {
  assert.equal(registry.countries.length, 8);
  const count = registry.countries.reduce((total, country) => total + (country.subregions || []).length, 0);
  assert.equal(count, 80);
  const keys = new Set(dataset.regions.map(region => region.countryCode + "|" + region.subregionId));
  for (const country of registry.countries) {
    for (const subregion of country.subregions) {
      assert.ok(keys.has(country.countryCode + "|" + subregion.id), country.countryCode + " " + subregion.id);
    }
  }
});
