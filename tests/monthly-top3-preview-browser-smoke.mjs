import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mime = { ".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".json":"application/json; charset=utf-8", ".css":"text/css; charset=utf-8" };
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    const file = path.resolve(root, "." + pathname);
    assert.ok(file.startsWith(root + path.sep) || file === root, "Invalid path");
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
  page.setDefaultTimeout(10000);
  await page.goto(`http://127.0.0.1:${address.port}/preview/app-data-preview/index.html`);
  await page.locator("#status").waitFor({ state: "visible" });
  await page.waitForFunction(() => document.querySelector("#status")?.textContent.includes("資料載入成功"));
  const dataset = JSON.parse(await fs.readFile(path.join(root, "public/data/asia-80-region-monthly-top3-display-policy.json"), "utf8"));
  const registry = JSON.parse(await fs.readFile(path.join(root, "config/global/weather-subregions.json"), "utf8"));
  const months = [...new Set(dataset.regions.flatMap(r => (r.monthlyRecommendations || []).map(m => m.month)))].sort();
  assert.equal(registry.countries.length, 8);
  let checked = 0;
  for (const country of registry.countries) {
    await page.locator("#country").selectOption(country.countryCode);
    const regionOptions = await page.locator("#region option").count();
    assert.equal(regionOptions, country.subregions.length, country.countryCode + " region option count");
    for (const subregion of country.subregions) {
      await page.locator("#region").selectOption(subregion.id);
      for (const month of months) {
        const expectedRegion = dataset.regions.find(r => r.countryCode === country.countryCode && r.subregionId === subregion.id);
        const expectedMonth = expectedRegion?.monthlyRecommendations?.find(m => m.month === month);
        if (!expectedMonth) continue;
        await page.locator("#month").selectOption(month);
        await page.waitForFunction(
          ({code, id, month}) => {
            const heading = document.querySelector("#result h2")?.textContent || "";
            return heading.includes(month) && heading.length > 0;
          },
          {code:country.countryCode,id:subregion.id,month}
        );
        const actualCards = await page.locator("#result article.item").count();
        assert.equal(actualCards, expectedMonth.recommendations.length,
          `${country.countryCode}/${subregion.id}/${month}: expected ${expectedMonth.recommendations.length}, got ${actualCards}`);
        if (actualCards > 0) {
          const dates = await page.locator("#result article.item .rank").allTextContents();
          assert.equal(dates.length, expectedMonth.recommendations.length);
          assert.ok(dates[0].includes("Top 1"), "First card must be Top 1");
        }
        checked++;
      }
    }
  }
  console.log(JSON.stringify({ browser:"Chromium", countries:registry.countries.length, regions:80, monthlySelectionsChecked:checked, datasetRecommendations:dataset.totalRecommendations, result:"PASS" }));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}

// Trigger the expanded browser workflow that also validates the staged production package.
