import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const archiveDir = path.join(root, "public/data/long-range/analog-daily-history");
const manifest = JSON.parse(await fs.readFile(path.join(archiveDir, "manifest.json"), "utf8"));
const EXPECTED_DAYS = 10958;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function quantile(values, q) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))];
}
function runLengths(flags, value) {
  const runs = [];
  let length = 0;
  for (const flag of flags) {
    if (flag === value) length++;
    else if (length) { runs.push(length); length = 0; }
  }
  if (length) runs.push(length);
  return runs;
}
function countRolling(flags, width, value) {
  let count = 0;
  for (let i = 0; i <= flags.length - width; i++) {
    let match = true;
    for (let j = 0; j < width; j++) if (flags[i + j] !== value) { match = false; break; }
    if (match) count++;
  }
  return count;
}

assert(manifest.recordType === "asia-eight-country-daily-analog-history-manifest", "Unexpected manifest type");
assert(manifest.provider === "Open-Meteo Historical Weather API" && manifest.model === "ERA5 reanalysis",
  "Historical source provenance mismatch");
assert(manifest.referencePeriod === "1991-2020" && manifest.expectedDaysPerRegion === EXPECTED_DAYS,
  "Historical period or expected day count mismatch");
assert(Array.isArray(manifest.completedRegionIds), "Manifest has no completed region list");
assert(new Set(manifest.completedRegionIds).size === manifest.completedRegionIds.length, "Duplicate completed region IDs");

const regions = [];
const errors = [];
for (const regionId of manifest.completedRegionIds) {
  try {
    const archive = JSON.parse(await fs.readFile(path.join(archiveDir, regionId + ".json"), "utf8"));
    assert(archive.recordType === "regional-daily-analog-history" && archive.regionId === regionId,
      regionId + ": archive identity mismatch");
    const daily = archive.daily ?? {};
    assert(archive.quality?.dateAxisComplete === true && archive.quality?.observedDays === EXPECTED_DAYS &&
      archive.quality?.missingPrecipitationDays === 0 && archive.quality?.missingTemperatureDays === 0,
      regionId + ": archive quality metadata is incomplete");
    const fields = ["time", "precipitationMm", "temperatureMinC", "temperatureMaxC"];
    for (const field of fields) assert(Array.isArray(daily[field]) && daily[field].length === EXPECTED_DAYS,
      regionId + ": invalid " + field + " length");
    const dates = daily.time;
    let invalid = 0, duplicateDates = 0;
    const seen = new Set();
    for (let i = 0; i < EXPECTED_DAYS; i++) {
      const date = dates[i];
      const expectedNext = i > 0 ? new Date(Date.parse(dates[i - 1] + "T00:00:00Z") + 86400000).toISOString().slice(0, 10) : null;
      if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          (i > 0 && date !== expectedNext)) invalid++;
      if (seen.has(date)) duplicateDates++;
      seen.add(date);
      if (![daily.precipitationMm[i], daily.temperatureMinC[i], daily.temperatureMaxC[i]]
        .every(value => typeof value === "number" && Number.isFinite(value)) ||
        daily.precipitationMm[i] < 0 || daily.temperatureMinC[i] > daily.temperatureMaxC[i]) invalid++;
    }
    assert(invalid === 0 && duplicateDates === 0, regionId + ": invalid or non-chronological daily rows (" + invalid + ")");
    const wetFlags = daily.precipitationMm.map(mm => mm >= 1);
    const wetRuns = runLengths(wetFlags, true);
    const dryRuns = runLengths(wetFlags, false);
    const dryThree = countRolling(wetFlags, 3, false);
    const wetThree = countRolling(wetFlags, 3, true);
    regions.push({
      regionId,
      countryCode: archive.countryCode ?? regionId.split("-")[0],
      days: EXPECTED_DAYS,
      startDate: dates[0],
      endDate: dates.at(-1),
      wetDayPct: Number((wetFlags.filter(Boolean).length / EXPECTED_DAYS * 100).toFixed(2)),
      wetSpellCount3Plus: wetRuns.filter(n => n >= 3).length,
      drySpellCount3Plus: dryRuns.filter(n => n >= 3).length,
      medianWetSpellDays: quantile(wetRuns, 0.5),
      medianDrySpellDays: quantile(dryRuns, 0.5),
      longestWetSpellDays: Math.max(0, ...wetRuns),
      longestDrySpellDays: Math.max(0, ...dryRuns),
      rolling3DayAllDryWindows: dryThree,
      rolling3DayAllWetWindows: wetThree,
      rolling3DayWindowCount: EXPECTED_DAYS - 2
    });
  } catch (error) {
    errors.push({ regionId, error: error.message });
  }
}
assert(errors.length === 0, "Archive audit failed: " + JSON.stringify(errors));
const countryCounts = {};
for (const region of regions) countryCounts[region.countryCode] = (countryCounts[region.countryCode] ?? 0) + 1;
const sum = key => regions.reduce((total, region) => total + region[key], 0);
const report = {
  schemaVersion: 1,
  auditType: "historical-daily-sequence-descriptive-audit",
  generatedAt: new Date().toISOString(),
  source: { provider: manifest.provider, model: manifest.model, referencePeriod: manifest.referencePeriod },
  interpretation: {
    suitableFor: ["historical wet/dry spell distribution", "three-day dry/wet sequence frequency", "regional archive completeness"],
    notSuitableFor: ["independent observation verification", "D17-D45 or D46-D90 forecast skill scores", "calibrated daily rain probabilities"],
    caveat: "ERA5 reanalysis is a historical reconstruction, not an independent station-observation validation set or archived forecast initialization."
  },
  coverage: {
    expectedRegions: manifest.expectedRegions,
    completedRegions: regions.length,
    coveragePct: Number((regions.length / manifest.expectedRegions * 100).toFixed(1)),
    regionsByCountry: countryCounts,
    totalDailyRecords: sum("days"),
    failedRegions: errors
  },
  aggregate: {
    meanRegionalWetDayPct: Number((regions.reduce((n, r) => n + r.wetDayPct, 0) / Math.max(1, regions.length)).toFixed(2)),
    regionsWithAtLeastOneThreeDayDryWindow: regions.filter(r => r.rolling3DayAllDryWindows > 0).length,
    regionsWithAtLeastOneThreeDayWetWindow: regions.filter(r => r.rolling3DayAllWetWindows > 0).length,
    totalThreeDayAllDryWindows: sum("rolling3DayAllDryWindows"),
    totalThreeDayAllWetWindows: sum("rolling3DayAllWetWindows"),
    totalWetSpells3Plus: sum("wetSpellCount3Plus"),
    totalDrySpells3Plus: sum("drySpellCount3Plus")
  },
  regions
};
const outDir = path.join(root, "artifacts/daily-pattern-history-audit");
await fs.mkdir(outDir, { recursive: true });
const outPath = path.join(outDir, "report.json");
await fs.writeFile(outPath, JSON.stringify(report, null, 2) + String.fromCharCode(10));
console.log(JSON.stringify({
  auditType: report.auditType,
  source: report.source,
  coverage: report.coverage,
  aggregate: report.aggregate,
  reportPath: "artifacts/daily-pattern-history-audit/report.json",
  interpretation: report.interpretation
}, null, 2));
