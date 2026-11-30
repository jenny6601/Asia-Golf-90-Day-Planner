import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const basePath = "/Asia-Golf-90-Day-Planner";
const mime = { ".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".json":"application/json; charset=utf-8" };
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    assert.ok(pathname.startsWith(basePath + "/"), "Request must use simulated GitHub Pages repository base path");
    const relative = pathname.slice(basePath.length);
    const file = path.resolve(root, "." + relative);
    assert.ok(file.startsWith(root + path.sep), "Invalid path");
    const body = await fs.readFile(file);
    res.writeHead(200, { "content-type": mime[path.extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404); res.end("Not found");
  }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`http://127.0.0.1:${address.port}${basePath}/preview/app-data-preview/index.html`);
  const result = await page.evaluate(async () => {
    const [{ getAppMonthlyTop3Selection, getAppMonthlyTop3Months }, registryResponse, datasetResponse] = await Promise.all([
      import("../../assets/js/monthly-top3-app-integration.js").then(module => module),
      fetch("../../release/production-top3-integration/data/weather-subregions.json"),
      fetch("../../release/production-top3-integration/data/asia-80-region-monthly-top3-display-policy.json")
    ]);
    if (!registryResponse.ok || !datasetResponse.ok) throw new Error("Staged package asset fetch failed");
    const registry = await registryResponse.json();
    const dataset = await datasetResponse.json();
    const months = [...new Set(dataset.regions.flatMap(region => (region.monthlyRecommendations || []).map(row => row.month)))].sort();
    let selections = 0;
    let recommendations = 0;
    for (const country of registry.countries) {
      for (const subregion of country.subregions) {
        const availableMonths = await getAppMonthlyTop3Months({
          countryCode: country.countryCode,
          subregionId: subregion.id,
          url: "../../release/production-top3-integration/data/asia-80-region-monthly-top3-display-policy.json"
        });
        for (const month of months) {
          if (!availableMonths.includes(month)) continue;
          const model = await getAppMonthlyTop3Selection({
            countryCode: country.countryCode,
            subregionId: subregion.id,
            month,
            subregion,
            url: "../../release/production-top3-integration/data/asia-80-region-monthly-top3-display-policy.json"
          });
          const expected = dataset.regions.find(row => row.countryCode === country.countryCode && row.subregionId === subregion.id)
            ?.monthlyRecommendations.find(row => row.month === month);
          if (!model || model.recommendations.length !== expected.recommendations.length) {
            throw new Error(`Recommendation count mismatch: ${country.countryCode}/${subregion.id}/${month}`);
          }
          if (model.recommendations.some((row, index, rows) => index > 0 && rows[index - 1].rank > row.rank)) {
            throw new Error(`Rank order mismatch: ${country.countryCode}/${subregion.id}/${month}`);
          }
          recommendations += model.recommendations.length;
          selections++;
        }
      }
    }
    return { countries: registry.countries.length, regions: registry.countries.reduce((sum, country) => sum + country.subregions.length, 0),
      months, selections, recommendations, datasetRegions: dataset.totalRegions, datasetBuckets: dataset.monthlyRegionBuckets };
  });
  assert.equal(result.countries, 8);
  assert.equal(result.regions, 80);
  assert.equal(result.datasetRegions, 80);
  assert.equal(result.datasetBuckets, 240);
  assert.equal(result.selections, 240);
  assert.equal(result.recommendations, 534);
  console.log(JSON.stringify({ basePath, browser:"Chromium", ...result, result:"PASS" }));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
