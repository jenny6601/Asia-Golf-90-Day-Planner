import fs from "node:fs/promises";
import { buildProviderProbeComparison } from "../assets/js/provider-probe-comparison.js";

const root = new URL("../", import.meta.url);
const outputDir = new URL("data/multi-source-course-forecasts/provider-probes/", root);
const expectedCountryCounts = { JP: 37, KR: 6, CN: 7, VN: 6, TH: 7, MY: 8, SG: 1, ID: 8 };
const results = [];
const batchMetadata = [];
for (let batch = 1; batch <= 8; batch++) {
  const path = new URL(`data/multi-source-course-forecasts/provider-probes/batches/batch-${String(batch).padStart(2, "0")}/latest.json`, root);
  const data = JSON.parse(await fs.readFile(path, "utf8"));
  if (data.batch !== batch || data.results?.length !== 10) {
    throw new Error(`Batch ${batch} is incomplete: expected exactly 10 regions.`);
  }
  const totals = data.totals || {};
  if (totals.weatherApiSuccess !== 10 || totals.openWeatherSuccess !== 10 || totals.failedRegions?.length) {
    throw new Error(`Batch ${batch} does not have 10 successful results from both providers.`);
  }
  batchMetadata.push({ batch, generatedAt: data.generatedAt, totals });
  results.push(...data.results);
}
const ids = results.map(item => item.representativeCourseId);
if (results.length !== 80 || new Set(ids).size !== 80) {
  throw new Error(`Expected 80 unique regional representatives; found ${results.length} rows and ${new Set(ids).size} unique IDs.`);
}
const countryCounts = Object.fromEntries(Object.keys(expectedCountryCounts).map(code => [
  code, results.filter(item => item.countryCode === code).length
]));
for (const [code, expected] of Object.entries(expectedCountryCounts)) {
  if (countryCounts[code] !== expected) {
    throw new Error(`Country coverage mismatch for ${code}: expected ${expected}, found ${countryCounts[code] || 0}.`);
  }
}
const probe = {
  schemaVersion: 1,
  generatedAt: batchMetadata.map(item => item.generatedAt).sort().at(-1),
  scope: "eight-country-80-region-provider-batch-snapshots",
  totalRegions: 80,
  batchMetadata,
  countryCounts,
  results
};
const snapshots = {};
const missingSnapshots = [];
for (const item of results) {
  const id = item.representativeCourseId;
  try {
    snapshots[id] = JSON.parse(await fs.readFile(new URL(`data/multi-source-course-forecasts/${id}.json`, root), "utf8"));
  } catch (error) {
    missingSnapshots.push({ courseId: id, reason: error.message });
  }
}
const report = buildProviderProbeComparison(probe, snapshots);
report.inputCoverage = {
  batchCount: batchMetadata.length,
  providerBatchRegions: results.length,
  uniqueRepresentatives: new Set(ids).size,
  countryCounts,
  courseSnapshotsFound: Object.keys(snapshots).length,
  courseSnapshotsMissing: missingSnapshots
};
report.retrievalTiming = {
  note: "Provider retrieval times are preserved per region. Daily forecast spread is diagnostic only; differing retrieval times and forecast horizons mean it is not an accuracy score.",
  regionsWithAllFourRetrievalTimes: report.regions.filter(region => Object.values(region.sourceRetrievedAt).every(Boolean)).length,
  maximumRetrievalTimeSpreadHours: Math.max(0, ...report.regions.map(region => region.retrievalTimeSpreadHours || 0))
};
await fs.mkdir(outputDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
await fs.writeFile(new URL("combined-latest.json", outputDir), JSON.stringify(probe, null, 2) + "\n");
await fs.writeFile(new URL(`combined-${stamp}.json`, outputDir), JSON.stringify(probe, null, 2) + "\n");
await fs.writeFile(new URL("comparison-latest.json", outputDir), JSON.stringify(report, null, 2) + "\n");
await fs.writeFile(new URL(`comparison-${stamp}.json`, outputDir), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({
  inputCoverage: report.inputCoverage,
  comparisonTotals: report.totals,
  retrievalTiming: report.retrievalTiming
}, null, 2));
