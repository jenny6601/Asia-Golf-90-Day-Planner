import fs from "node:fs/promises";
import { buildProviderProbeComparison } from "../assets/js/provider-probe-comparison.js";

const root = new URL("../", import.meta.url);
const probePath = new URL("data/multi-source-course-forecasts/provider-probes/latest.json", root);
const probe = JSON.parse(await fs.readFile(probePath, "utf8"));
const snapshots = {};
for (const item of probe.results || []) {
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
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
await fs.writeFile(new URL("comparison-latest.json", outputDir), JSON.stringify(report, null, 2) + "\n");
await fs.writeFile(new URL("comparison-" + stamp + ".json", outputDir), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report.totals));
for (const region of report.regions) {
  const first = region.days.find(day => day.metrics.precipitationMm.sourceCount > 0);
  console.log(JSON.stringify({
    countryCode: region.countryCode,
    courseId: region.representativeCourseId,
    sourceCoverage: region.sourceCoverage,
    firstRainComparison: first ? { date: first.date, sources: first.sources, spreadMm: first.metrics.precipitationMm.spread } : null
  }));
}
