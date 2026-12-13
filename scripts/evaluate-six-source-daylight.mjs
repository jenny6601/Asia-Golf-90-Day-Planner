import fs from "node:fs/promises";
import { buildSixSourceDaylightEvaluation } from "../assets/js/six-source-daylight-evaluation.js";

const root = new URL("../", import.meta.url);
const newBatches = [];
const legacyBatches = [];
for (let batch = 1; batch <= 8; batch++) {
  const suffix = String(batch).padStart(2, "0");
  const newPath = new URL(`data/multi-source-course-forecasts/provider-probes/six-source-expansion/batch-${suffix}/latest.json`, root);
  const legacyPath = new URL(`data/multi-source-course-forecasts/provider-probes/batches/batch-${suffix}/latest.json`, root);
  newBatches.push(JSON.parse(await fs.readFile(newPath, "utf8")));
  legacyBatches.push(JSON.parse(await fs.readFile(legacyPath, "utf8")));
}
const courseSnapshots = {};
const missingCourseSnapshots = [];
for (const item of newBatches.flatMap(batch => batch.results)) {
  const id = item.representativeCourseId;
  try {
    courseSnapshots[id] = JSON.parse(await fs.readFile(new URL(`data/multi-source-course-forecasts/${id}.json`, root), "utf8"));
  } catch (error) {
    missingCourseSnapshots.push({ regionId: item.regionId, courseId: id, reason: error.message });
  }
}
const report = buildSixSourceDaylightEvaluation(newBatches, new Date().toISOString(), { legacyBatches, courseSnapshots });
report.inputCoverage = {
  existingProviderBatches: legacyBatches.length,
  existingProviderRegions: legacyBatches.reduce((sum, batch) => sum + (batch.results?.length || 0), 0),
  courseSnapshotsFound: Object.keys(courseSnapshots).length,
  courseSnapshotsMissing: missingCourseSnapshots
};
const outputDir = new URL("data/multi-source-course-forecasts/provider-probes/six-source-expansion/evaluation/", root);
await fs.mkdir(outputDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
await fs.writeFile(new URL("coverage-latest.json", outputDir), JSON.stringify(report, null, 2) + "\n");
await fs.writeFile(new URL(`coverage-${stamp}.json`, outputDir), JSON.stringify(report, null, 2) + "\n");
for (const [provider, summary] of Object.entries(report.providers)) {
  console.log(JSON.stringify({
    provider: summary.label, regions: summary.regions, successfulRegions: summary.successfulRegions,
    nativeRows: summary.totalNativeRows, daylightRows: summary.daylightRows,
    daylightRowsByLead: summary.daylightRowsByLead, missingTemperatureC: summary.missingTemperatureC,
    missingFeelsLikeC: summary.missingFeelsLikeC, dailySnowSummaryDays: summary.dailySnowSummaryDays
  }));
}
console.log(JSON.stringify({ inputCoverage: report.inputCoverage, accuracy: report.accuracy, countryCounts: report.countryCounts }));
