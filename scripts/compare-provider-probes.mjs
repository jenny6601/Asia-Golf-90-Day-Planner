import fs from "node:fs/promises";
import { buildProviderProbeComparison } from "../assets/js/provider-probe-comparison.js";

// Six-source diagnostic path: joins the four-source probe with the isolated Xweather/WWO snapshot.\nconst root = new URL("../", import.meta.url);
const probePath = new URL("data/multi-source-course-forecasts/provider-probes/latest.json", root);
const probe = JSON.parse(await fs.readFile(probePath, "utf8"));
const xweatherWwoPath = new URL("data/multi-source-course-forecasts/provider-probes/xweather-wwo/latest.json", root);
const xweatherWwo = JSON.parse(await fs.readFile(xweatherWwoPath, "utf8"));
const extraByCourseId = new Map((xweatherWwo.results || []).map(item => [item.representativeCourseId, item]));
for (const item of probe.results || []) {
  const extra = extraByCourseId.get(item.representativeCourseId);
  if (extra) {
    item.providers.xweather = extra.providers?.xweather || null;
    item.providers.wwo = extra.providers?.wwo || null;
  }
}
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
console.log(JSON.stringify({ ...report.totals, providerCount: 6, xweatherWwoRetrievedAt: xweatherWwo.generatedAt }));
for (const region of report.regions) {
  const first = region.days.find(day => day.metrics.precipitationMm.sourceCount > 0);
  console.log(JSON.stringify({
    countryCode: region.countryCode,
    courseId: region.representativeCourseId,
    sourceCoverage: region.sourceCoverage,
    firstRainComparison: first ? { date: first.date, sources: first.sources, spreadMm: first.metrics.precipitationMm.spread } : null
  }));
}
