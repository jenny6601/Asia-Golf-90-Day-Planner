import fs from "node:fs/promises";
import { buildProviderProbeComparison } from "../assets/js/provider-probe-comparison.js";

const root = new URL("../", import.meta.url);
const batchRoot = new URL("data/multi-source-course-forecasts/provider-probes/six-source-expansion/", root);
const results = [];
for (let batch = 1; batch <= 8; batch += 1) {
  const name = "batch-" + String(batch).padStart(2, "0") + "/latest.json";
  const payload = JSON.parse(await fs.readFile(new URL(name, batchRoot), "utf8"));
  results.push(...(payload.results || []));
}
const unique = new Map(results.map(item => [item.representativeCourseId, item]));
if (unique.size !== 80) throw new Error("Expected 80 unique regions; found " + unique.size);

const probe = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  scope: "eight-country-80-region-xweather-wwo-with-vc-foreca-snapshots",
  results: [...unique.values()].map(item => ({
    countryCode: item.countryCode,
    subregionId: item.subregionId,
    representativeCourseId: item.representativeCourseId,
    timezone: item.timezone,
    providers: {
      xweather: item.providers?.xweather || null,
      wwo: item.providers?.worldWeatherOnline || null
    }
  }))
};

const snapshots = {};
for (const item of probe.results) {
  const id = item.representativeCourseId;
  try {
    snapshots[id] = JSON.parse(await fs.readFile(new URL("data/multi-source-course-forecasts/" + id + ".json", root), "utf8"));
  } catch (error) {
    console.warn("Snapshot unavailable for " + id + ": " + error.message);
  }
}
const report = buildProviderProbeComparison(probe, snapshots);
const outputDir = new URL("data/multi-source-course-forecasts/provider-probes/", root);
await fs.mkdir(outputDir, { recursive: true });
await fs.writeFile(new URL("four-source-80-region-comparison.json", outputDir), JSON.stringify(report, null, 2) + "\\n");
const sourceSuccess = Object.fromEntries(["visualCrossing", "foreca", "xweather", "wwo"].map(provider => [
  provider,
  report.regions.filter(region => region.sourceCoverage[provider] > 0).length
]));
const summary = {
  generatedAt: report.generatedAt,
  regionCount: report.totals.regions,
  sourceSuccess,
  regionsWithAllFourSources: report.regions.filter(region =>
    ["visualCrossing", "foreca", "xweather", "wwo"].every(provider => region.sourceCoverage[provider] > 0)
  ).length,
  daysWithAllFourSources: report.regions.reduce((sum, region) => sum + region.days.filter(day =>
    ["visualCrossing", "foreca", "xweather", "wwo"].every(provider => day.sources[provider])
  ).length, 0),
  interpretation: "Four-source forecast coverage and disagreement only; not an accuracy score because verifying observations are not included."
};
await fs.writeFile(new URL("four-source-80-region-summary.json", outputDir), JSON.stringify(summary, null, 2) + "\\n");
console.log(JSON.stringify(summary));
