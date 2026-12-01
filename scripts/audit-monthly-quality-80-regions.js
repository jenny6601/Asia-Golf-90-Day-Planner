import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fetchRegionalSeasonalBatch } from "../assets/js/regional-seasonal-provider.js";
import { auditMonthlySpatialPlausibility } from "../assets/js/seasonal-monthly-quality.js";

const registry = JSON.parse(await readFile(new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"));
const regions = registry.countries.flatMap(country =>
  country.subregions.map(region => ({ ...region, countryCode: country.countryCode }))
);
const runAt = new Date().toISOString();
function localDateAt(timezone, instant) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}
function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a,b)=>a-b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid-1] + sorted[mid]) / 2;
}
function summarizeFlags(rows) {
  const flagCounts = {};
  for (const row of rows) for (const flag of row.flags) flagCounts[flag] = (flagCounts[flag] ?? 0) + 1;
  return {
    records: rows.length,
    flaggedRecords: rows.filter(row => row.disposition === "review-required").length,
    flagCounts
  };
}
const report = {
  schemaVersion: 1,
  auditId: "B2.13.7-80-REGION-MONTHLY-PLAUSIBILITY",
  runAt,
  requestedRegions: regions.length,
  status: "running",
  methodology: {
    source: "Open-Meteo Seasonal Forecast API, separately requested ECMWF SEAS5 monthly model",
    horizon: "D46-D90 calendar-month anomalies only",
    temperature: "°C anomaly; absolute review boundary ±5°C",
    precipitation: "mm monthly anomaly; absolute review boundary ±300mm",
    spatialComparison: "same-country nearest three regions within 500km; robust median/MAD, minimum review floor ±1.5°C or ±50mm",
    rules: "review flags are conservative screening prompts only; never auto-correct, delete, interpolate, or impute values",
    exclusions: ["ERA5-Land", "SEAS5 hindcast", "station data"],
    activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
  }
};
try {
  if (regions.length !== 80) throw new Error("Expected exactly 80 regions, found " + regions.length);
  const batch = await fetchRegionalSeasonalBatch(regions, { concurrency: 2 });
  const meta = new Map(regions.map(region => [region.id, region]));
  const records = batch.results.map(result => {
    const source = result.sourceEvidence?.monthly ?? {};
    const region = meta.get(result.region.id);
    const timezone = region.candidateCoordinates.timezone;
    const referenceDate = localDateAt(timezone, new Date(runAt));
    const targetMonths = [
      new Date(Date.parse(referenceDate + "T00:00:00Z") + 45 * 86400000).toISOString().slice(0,7),
      new Date(Date.parse(referenceDate + "T00:00:00Z") + 89 * 86400000).toISOString().slice(0,7)
    ];
    const months = targetMonths.map(month => {
      const matches = result.monthlySignals.filter(row => row.month === month);
      if (matches.length !== 1) return {
        month, status: matches.length ? "duplicate-month" : "missing-month",
        temperature: { value: null, unit: null },
        precipitation: { value: null, unit: null }, provenance: null
      };
      const row = matches[0];
      return {
        month, status: "available",
        temperature: { value: row.temperatureAnomalyC, unit: row.units?.temperatureAnomalyC ?? null },
        precipitation: { value: row.precipitationAnomaly, unit: row.precipitationAnomalyUnit ?? null },
        provenance: {
          source: row.sourceEvidence?.source ?? null,
          sourceVersion: row.sourceEvidence?.sourceVersion ?? null,
          modelFamily: row.modelFamily ?? null,
          issuedAt: row.sourceEvidence?.issuedAt ?? null
        }
      };
    });
    return {
      id: result.region.id,
      countryCode: result.region.countryCode,
      name: region.label ?? region.subregion ?? result.region.id,
      timezone,
      coordinates: { latitude: region.candidateCoordinates.latitude, longitude: region.candidateCoordinates.longitude },
      sourceStatus: result.status,
      modelId: result.modelId?.monthly ?? null,
      providerFetchedAt: source.fetchedAt ?? result.fetchedAt ?? null,
      providerResponseModel: source.responseModel ?? null,
      modelGenerationTimeMs: source.generationTimeMs ?? null,
      months
    };
  });
  const months = [...new Set(records.flatMap(row => row.months.map(item => item.month)))].sort();
  const spatialResults = months.flatMap(month => auditMonthlySpatialPlausibility(records, month));
  const regionReports = records.map(record => ({
    id: record.id, countryCode: record.countryCode, name: record.name,
    sourceStatus: record.sourceStatus, modelId: record.modelId,
    providerFetchedAt: record.providerFetchedAt, providerResponseModel: record.providerResponseModel,
    modelGenerationTimeMs: record.modelGenerationTimeMs,
    months: record.months,
    checks: spatialResults.filter(row => row.id === record.id)
  }));
  const monthSummaries = Object.fromEntries(months.map(month => {
    const rows = spatialResults.filter(row => row.month === month);
    return [month, summarizeFlags(rows)];
  }));
  const byCountry = Object.fromEntries(registry.countries.map(country => [
    country.countryCode,
    summarizeFlags(spatialResults.filter(row => row.countryCode === country.countryCode))
  ]));
  const okiRows = spatialResults.filter(row => row.id.startsWith("JP-OKI-"));
  const allValues = records.flatMap(row => row.months.map(month => ({
    countryCode: row.countryCode, month: month.month,
    temperature: month.temperature.value, precipitation: month.precipitation.value
  })));
  const numeric = key => allValues.map(row => row[key]).filter(Number.isFinite);
  const distributions = Object.fromEntries(["temperature","precipitation"].map(key => {
    const values = numeric(key);
    return [key, { count: values.length, min: values.length ? Math.min(...values) : null,
      median: median(values), max: values.length ? Math.max(...values) : null }];
  }));
  const provenanceIssues = records.filter(row =>
    row.sourceStatus !== "complete" || row.modelId !== "ecmwf_seas5" ||
    !row.providerFetchedAt || !row.months.every(month => month.status === "available" &&
      month.provenance?.sourceVersion === "ecmwf_seas5")
  ).map(row => ({ id: row.id, sourceStatus: row.sourceStatus, modelId: row.modelId,
    providerFetchedAt: row.providerFetchedAt, months: row.months.map(m=>({month:m.month,status:m.status,sourceVersion:m.provenance?.sourceVersion??null})) }));
  report.status = batch.status;
  report.statusCounts = batch.counts;
  report.months = months;
  report.distributions = distributions;
  report.monthSummaries = monthSummaries;
  report.byCountry = byCountry;
  report.japanOkinawa = summarizeFlags(okiRows);
  report.provenanceIssues = provenanceIssues;
  report.regions = regionReports;
  report.spatialReviewCount = spatialResults.filter(row => row.disposition === "review-required").length;
  report.qualityStatus = batch.status !== "complete" || provenanceIssues.length
    ? "incomplete-coverage-or-provenance"
    : report.spatialReviewCount ? "review-required" : "pass";
} catch (error) {
  report.status = "failed";
  report.error = error instanceof Error ? error.message : String(error);
}
await mkdir(new URL("../artifacts/b2-13/", import.meta.url), { recursive: true });
await writeFile(new URL("../artifacts/b2-13/monthly-quality-80-region-audit.json", import.meta.url),
  JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({
  auditId: report.auditId, status: report.status, requestedRegions: report.requestedRegions,
  statusCounts: report.statusCounts ?? null, qualityStatus: report.qualityStatus ?? null,
  distributions: report.distributions ?? null, monthSummaries: report.monthSummaries ?? null,
  spatialReviewCount: report.spatialReviewCount ?? null, provenanceIssues: report.provenanceIssues?.length ?? null,
  japanOkinawa: report.japanOkinawa ?? null,
  output: "artifacts/b2-13/monthly-quality-80-region-audit.json"
}, null, 2));
if (report.status !== "complete") process.exitCode = 1;
