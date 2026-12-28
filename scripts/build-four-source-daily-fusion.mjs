import fs from "node:fs/promises";
import { attachProbeSourcesToSnapshot, buildNineToFifteenDailyRows } from "../assets/js/short-range-window-adapter.js";

const root = new URL("../", import.meta.url);
const batchRoot = new URL("data/multi-source-course-forecasts/provider-probes/six-source-expansion/", root);
const all = [];
for (let batch = 1; batch <= 8; batch += 1) {
  const file = "batch-" + String(batch).padStart(2, "0") + "/latest.json";
  const payload = JSON.parse(await fs.readFile(new URL(file, batchRoot), "utf8"));
  all.push(...(payload.results || []));
}
const unique = new Map(all.map(item => [item.representativeCourseId, item]));
if (unique.size !== 80) throw new Error("Expected 80 unique regions; found " + unique.size);

const regions = [];
for (const probe of unique.values()) {
  const id = probe.representativeCourseId;
  let snapshot;
  try {
    snapshot = JSON.parse(await fs.readFile(new URL("data/multi-source-course-forecasts/" + id + ".json", root), "utf8"));
  } catch (error) {
    regions.push({ representativeCourseId: id, status: "snapshot-unavailable", error: error.message });
    continue;
  }
  const attached = attachProbeSourcesToSnapshot(snapshot, probe);
  const referenceDate = snapshot.range?.startDate;
  if (!referenceDate) {
    regions.push({ representativeCourseId: id, status: "missing-reference-date" });
    continue;
  }
  const result = buildNineToFifteenDailyRows(attached, referenceDate, 16);
  regions.push({
    representativeCourseId: id,
    countryCode: probe.countryCode,
    subregionId: probe.subregionId,
    timezone: snapshot.course?.timezone || probe.timezone || null,
    status: "processed",
    generatedAt: snapshot.generatedAt || null,
    sourceAvailability: Object.fromEntries(["visualCrossing", "foreca", "xweather", "wwo"].map(provider => [
      provider,
      Array.isArray(attached.sources?.[provider]?.hourly) && attached.sources[provider].hourly.length > 0
    ])),
    coverage: result.coverage,
    daily: result.rows
  });
}
const providers = ["visualCrossing", "foreca", "xweather", "wwo"];
const summary = {
  generatedAt: new Date().toISOString(),
  reportType: "development-four-source-dynamic-daily-fusion",
  regionCount: regions.length,
  processedRegions: regions.filter(region => region.status === "processed").length,
  providerRegionCoverage: Object.fromEntries(providers.map(provider => [provider,
    regions.filter(region => region.sourceAvailability?.[provider]).length
  ])),
  dailyRows: regions.reduce((sum, region) => sum + Object.keys(region.daily || {}).length, 0),
  interpretation: "Development-only 09:00-15:00 local daily fusion. Missing provider/metric values are excluded and remaining weights are renormalized. This is forecast fusion, not observation-verified accuracy."
};
const output = { schemaVersion: 1, summary, regions };
const outputDir = new URL("data/multi-source-course-forecasts/provider-probes/", root);
await fs.mkdir(outputDir, { recursive: true });
await fs.writeFile(new URL("four-source-daily-fusion-development.json", outputDir), JSON.stringify(output, null, 2) + "\n");
await fs.writeFile(new URL("four-source-daily-fusion-summary.json", outputDir), JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify(summary));
