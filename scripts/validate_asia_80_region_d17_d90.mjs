#!/usr/bin/env node
import fs from "node:fs/promises";

const inputPath = process.argv[2] || "artifacts/asia-80-region-d17-d90-outlook.json";
const outputPath = process.argv[3] || "artifacts/asia-80-region-d17-d90-validation.json";
const EXPECTED_COUNTS = { JP:37, KR:6, CN:7, VN:6, TH:7, MY:8, SG:1, ID:8 };
const EXPECTED = 80;
const HORIZONS = {
  D17_D45: { start:17, end:45, model:"ECMWF EC46", periodType:"weekly" },
  D46_D90: { start:46, end:90, model:"ECMWF SEAS5", periodType:"monthly" }
};
const isValue = value => typeof value === "number" && Number.isFinite(value);

function signalFieldCount(seasonal) {
  return seasonal && typeof seasonal === "object"
    ? Object.values(seasonal).filter(isValue).length
    : 0;
}

function validateRegion(region) {
  const periods = Array.isArray(region?.outlook?.periods) ? region.outlook.periods : [];
  const result = {};
  for (const [key, horizon] of Object.entries(HORIZONS)) {
    let expectedDays = horizon.end - horizon.start + 1;
    let historicalDays = 0;
    let seasonalSignalDays = 0;
    let missingSignalDays = 0;
    let periodsWithSignal = 0;
    let periodsWithoutSignal = 0;
    const periodRows = periods.filter(period => period?.horizon === key.replace("_", "-") || (
      key === "D17_D45" ? period?.periodType === "weekly" : period?.periodType === "monthly"
    ));
    for (const period of periodRows) {
      const start = Number(period.leadStart), end = Number(period.leadEnd);
      if (!Number.isInteger(start) || !Number.isInteger(end) || end < start) continue;
      const overlap = Math.max(0, Math.min(end, horizon.end) - Math.max(start, horizon.start) + 1);
      if (!overlap) continue;
      const historical = period.historical || {};
      const historyOk = isValue(historical.rainFrequencyPct) || isValue(historical.meanDailyRainMm) ||
        isValue(historical.highMeanC) || isValue(historical.lowMeanC);
      if (historyOk) historicalDays += overlap;
      if (signalFieldCount(period.seasonal) > 0) {
        seasonalSignalDays += overlap;
        periodsWithSignal++;
      } else {
        missingSignalDays += overlap;
        periodsWithoutSignal++;
      }
    }
    result[key] = {
      expectedDays,
      historicalDays: Math.min(expectedDays, historicalDays),
      historicalCoveragePct: Number((Math.min(expectedDays, historicalDays) / expectedDays * 100).toFixed(2)),
      seasonalSignalDays: Math.min(expectedDays, seasonalSignalDays),
      seasonalSignalCoveragePct: Number((Math.min(expectedDays, seasonalSignalDays) / expectedDays * 100).toFixed(2)),
      missingSignalDays: Math.min(expectedDays, missingSignalDays),
      periodsWithSignal,
      periodsWithoutSignal
    };
  }
  return result;
}

const input = JSON.parse(await fs.readFile(inputPath, "utf8"));
const rows = Array.isArray(input.regions) ? input.regions : [];
const counts = Object.fromEntries(Object.keys(EXPECTED_COUNTS).map(code => [code, 0]));
const ids = new Set();
const regions = [];
const structuralErrors = [];
for (const row of rows) {
  if (!Object.hasOwn(counts, row.countryCode)) structuralErrors.push("Unexpected country: " + row.countryCode);
  else counts[row.countryCode]++;
  if (!row.subregionId || ids.has(row.subregionId)) structuralErrors.push("Missing/duplicate region id: " + row.subregionId);
  ids.add(row.subregionId);
  if (row.status !== "complete" || !row.outlook) structuralErrors.push("Region not complete: " + row.subregionId);
  regions.push({ countryCode:row.countryCode, subregionId:row.subregionId, status:row.status, horizons:validateRegion(row) });
}
if (rows.length !== EXPECTED) structuralErrors.push("Expected 80 regions, received " + rows.length);
for (const [code, expected] of Object.entries(EXPECTED_COUNTS)) {
  if (counts[code] !== expected) structuralErrors.push(code + " expected " + expected + ", received " + counts[code]);
}

const totals = {};
for (const key of Object.keys(HORIZONS)) {
  const values = regions.map(region => region.horizons[key]);
  const expectedRegionDays = EXPECTED * HORIZONS[key].end - EXPECTED * (HORIZONS[key].start - 1);
  const historicalRegionDays = values.reduce((sum, value) => sum + value.historicalDays, 0);
  const seasonalSignalRegionDays = values.reduce((sum, value) => sum + value.seasonalSignalDays, 0);
  totals[key] = {
    model:HORIZONS[key].model,
    expectedRegionDays,
    historicalRegionDays,
    historicalCoveragePct:Number((historicalRegionDays / expectedRegionDays * 100).toFixed(2)),
    seasonalSignalRegionDays,
    seasonalSignalCoveragePct:Number((seasonalSignalRegionDays / expectedRegionDays * 100).toFixed(2)),
    missingSeasonalSignalRegionDays:expectedRegionDays-seasonalSignalRegionDays
  };
}
const report = {
  schemaVersion:1,
  generatedAt:new Date().toISOString(),
  sourceArtifact:inputPath,
  overallStatus:structuralErrors.length ? "STRUCTURAL_ERROR" :
    Object.values(totals).every(item => item.seasonalSignalCoveragePct === 100) ? "FULL_SEASONAL_SIGNAL" : "PARTIAL_SEASONAL_SIGNAL",
  expectedRegions:EXPECTED,
  actualRegions:rows.length,
  countryCounts:counts,
  structuralErrors,
  horizons:totals,
  regions
};
await fs.mkdir(new URL("../artifacts/", import.meta.url), { recursive:true }).catch(()=>{});
await fs.writeFile(outputPath, JSON.stringify(report,null,2));
console.log(JSON.stringify({overallStatus:report.overallStatus,countryCounts:counts,horizons:totals,structuralErrors}));
if (structuralErrors.length) process.exitCode = 1;
