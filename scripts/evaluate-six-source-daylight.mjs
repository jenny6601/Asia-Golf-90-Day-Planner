import fs from "node:fs/promises";
import { buildSixSourceDaylightEvaluation } from "../assets/js/six-source-daylight-evaluation.js";

const root = new URL("../", import.meta.url);
const batches = [];
for (let batch = 1; batch <= 8; batch++) {
  const path = new URL(`data/multi-source-course-forecasts/provider-probes/six-source-expansion/batch-${String(batch).padStart(2, "0")}/latest.json`, root);
  batches.push(JSON.parse(await fs.readFile(path, "utf8")));
}
const report = buildSixSourceDaylightEvaluation(batches);
const outputDir = new URL("data/multi-source-course-forecasts/provider-probes/six-source-expansion/evaluation/", root);
await fs.mkdir(outputDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
await fs.writeFile(new URL("coverage-latest.json", outputDir), JSON.stringify(report, null, 2) + "\n");
await fs.writeFile(new URL(`coverage-${stamp}.json`, outputDir), JSON.stringify(report, null, 2) + "\n");
for (const [provider, summary] of Object.entries(report.providers)) {
  console.log(JSON.stringify({
    provider: summary.label,
    regions: summary.regions,
    successfulRegions: summary.successfulRegions,
    daylightRows: summary.daylightRows,
    daylightRowsByLead: summary.daylightRowsByLead,
    missingHourlySnowCm: summary.missingHourlySnowCm,
    dailySnowKnownDays: summary.dailySnowKnownDays,
    dailySnowPositiveDays: summary.dailySnowPositiveDays
  }));
}
console.log(JSON.stringify({ accuracy: report.accuracy, countryCounts: report.countryCounts }));
