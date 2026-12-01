import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildHistoricalTripWindowBaseline } from "../assets/js/historical-trip-window-baseline.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const archiveDir = path.join(root, "public/data/long-range/analog-daily-history");
const manifest = JSON.parse(await fs.readFile(path.join(archiveDir, "manifest.json"), "utf8"));
if (manifest.recordType !== "asia-eight-country-daily-analog-history-manifest" ||
    manifest.referencePeriod !== "1991-2020" || manifest.expectedRegions !== 79) {
  throw new Error("Unexpected historical archive manifest");
}
const regions = [];
const failures = [];
for (const regionId of manifest.completedRegionIds) {
  try {
    const archive = JSON.parse(await fs.readFile(path.join(archiveDir, regionId + ".json"), "utf8"));
    if (archive.regionId !== regionId || archive.quality?.dateAxisComplete !== true ||
        archive.quality?.observedDays !== manifest.expectedDaysPerRegion ||
        archive.quality?.missingPrecipitationDays !== 0 || archive.quality?.missingTemperatureDays !== 0) {
      throw new Error("Archive identity or completeness metadata failed");
    }
    const result = buildHistoricalTripWindowBaseline(archive);
    if (result.coverage.invalidWindows > 0) throw new Error("Invalid trip windows: " + result.coverage.invalidWindows);
    regions.push(result);
  } catch (error) {
    failures.push({ regionId, error: error.message });
  }
}
if (failures.length) throw new Error("Trip-window baseline failed: " + JSON.stringify(failures));
const countryCoverage = {};
for (const region of regions) countryCoverage[region.countryCode] = (countryCoverage[region.countryCode] ?? 0) + 1;
const allMonths = regions.flatMap(region => region.months.map(month => ({ regionId: region.regionId, ...month })));
const totals = allMonths.reduce((acc, row) => {
  for (const key of ["candidateWindows","dryThreeDayWindows","mixedRainWindows","wetThreeDayWindows","freezeAffectedWindows"]) {
    acc[key] = (acc[key] ?? 0) + row[key];
  }
  return acc;
}, {});
const report = {
  schemaVersion: 1,
  auditType: "historical-five-day-golf-trip-window-baseline",
  generatedAt: new Date().toISOString(),
  source: {
    provider: manifest.provider,
    model: manifest.model,
    referencePeriod: manifest.referencePeriod
  },
  method: {
    tripShape: "5-days-4-nights",
    golfDays: "days-2-to-4",
    wetDayThresholdMm: 1,
    japanKoreaFreezeRule: "any-golf-day-minimum-temperature-below-0C-is-not-playable",
    snowAssessment: "not included because this archive has no snow variable",
    monthAttribution: "all-three-golf-days-must-fall-within-one-calendar-month",
    noForecastSkillClaim: true
  },
  coverage: {
    expectedRegions: manifest.expectedRegions,
    completedRegions: regions.length,
    coveragePct: Number((regions.length / manifest.expectedRegions * 100).toFixed(1)),
    regionsByCountry: countryCoverage,
    regionMonthRows: allMonths.length,
    totalFiveDayWindows: regions.reduce((sum, region) => sum + region.coverage.totalFiveDayWindows, 0),
    monthlyEligibleWindows: allMonths.reduce((sum, row) => sum + row.candidateWindows, 0),
    skippedCrossMonthWindows: regions.reduce((sum, region) => sum + region.coverage.skippedCrossMonthWindows, 0),
    invalidWindows: regions.reduce((sum, region) => sum + region.coverage.invalidWindows, 0)
  },
  aggregateDescriptiveCounts: totals,
  interpretation: {
    suitableFor: [
      "historical frequency of dry, mixed and wet three-golf-day sequences within five-day trips",
      "regional monthly climate baseline and sub-zero screening frequency",
      "comparison of candidate trip windows within a region and month"
    ],
    notSuitableFor: [
      "D17-D45 or D46-D90 forecast skill verification",
      "independent station-observation validation",
      "snow-day exclusion",
      "calibrated future daily rain probabilities"
    ],
    caveat: "These are historical ERA5 reanalysis frequencies. They are not forecast probabilities and must not be presented as future trip guarantees."
  },
  regions
};
const outDir = path.join(root, "artifacts/historical-five-day-trip-baseline");
await fs.mkdir(outDir, { recursive: true });
const outPath = path.join(outDir, "report.json");
await fs.writeFile(outPath, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({
  auditType: report.auditType,
  source: report.source,
  coverage: report.coverage,
  aggregateDescriptiveCounts: report.aggregateDescriptiveCounts,
  reportPath: "artifacts/historical-five-day-trip-baseline/report.json",
  interpretation: report.interpretation
}, null, 2));
