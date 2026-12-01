import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fetchRegionalSeasonalBatch } from "../assets/js/regional-seasonal-provider.js";
import { buildMonthlyTrendInterpretation } from "../assets/js/seasonal-monthly-interpretation.js";

const registry = JSON.parse(await readFile(
  new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"
));
const regions = registry.countries.flatMap(country =>
  country.subregions.map(region => ({ ...region, countryCode: country.countryCode }))
);
const metadata = new Map(regions.map(region => [region.id, region]));
const runAt = new Date().toISOString();

function localDateAt(timezone, instant) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}
function summarizeRegion(result) {
  const meta = metadata.get(result.region.id) ?? {};
  const referenceDate = localDateAt(result.region.timezone, new Date(runAt));
  const trend = buildMonthlyTrendInterpretation({
    monthlySignals: result.monthlySignals,
    referenceDate
  });
  const monthlyEvidence = result.sourceEvidence?.monthly ?? {};
  const modelId = result.modelId?.monthly ?? null;
  const modelMismatch = modelId !== "ecmwf_seas5";
  return {
    id: result.region.id,
    countryCode: result.region.countryCode,
    regionName: meta.regionDisplayName ?? meta.regionName ?? meta.region ?? result.region.id,
    subregionName: meta.subregion ?? meta.label ?? result.region.id,
    japanOkinawa: result.region.countryCode === "JP" &&
      /OKI|OKINAWA|MIYAKO|YAEYAMA/i.test(result.region.id + " " + (meta.regionDisplayName ?? "") + " " + (meta.subregion ?? "")),
    referenceDateLocal: referenceDate,
    sourceStatus: result.status,
    sourceFailureReason: result.quality?.reason ?? null,
    monthlySource: {
      provider: monthlyEvidence.provider ?? result.provider ?? null,
      requestedModel: monthlyEvidence.requestedModel ?? modelId,
      responseModel: monthlyEvidence.responseModel ?? null,
      modelId,
      fetchedAt: monthlyEvidence.fetchedAt ?? result.fetchedAt ?? null,
      issuedAt: monthlyEvidence.issuedAt ?? result.quality?.monthlyIssuedAt ?? null,
      modelMismatch
    },
    monthlyCoverage: {
      expected: trend.expectedMonthCount,
      available: trend.availableMonthCount,
      missingMonths: trend.missingMonths
    },
    trend
  };
}
function summarizeGroup(rows) {
  const count = predicate => rows.filter(predicate).length;
  return {
    regions: rows.length,
    completeMonthlyCoverage: count(row => row.monthlyCoverage.missingMonths.length === 0 && !row.monthlySource.modelMismatch),
    incompleteMonthlyCoverage: count(row => row.monthlyCoverage.missingMonths.length > 0),
    modelMismatch: count(row => row.monthlySource.modelMismatch),
    temperature: {
      warmer: count(row => row.trend.temperature.direction === "positive"),
      cooler: count(row => row.trend.temperature.direction === "negative"),
      nearNormal: count(row => row.trend.temperature.direction === "neutral"),
      mixedByMonth: count(row => row.trend.temperature.direction === "mixed-by-month"),
      insufficient: count(row => row.trend.temperature.direction === "insufficient-data")
    },
    precipitation: {
      wetter: count(row => row.trend.precipitation.direction === "positive"),
      drier: count(row => row.trend.precipitation.direction === "negative"),
      nearNormal: count(row => row.trend.precipitation.direction === "neutral"),
      mixedByMonth: count(row => row.trend.precipitation.direction === "mixed-by-month"),
      insufficient: count(row => row.trend.precipitation.direction === "insufficient-data")
    }
  };
}

const report = {
  schemaVersion: 1,
  auditId: "B2.13.6-80-REGION-MONTHLY-TREND-INTERPRETATION",
  runAt,
  requestedRegions: regions.length,
  status: "running",
  methodology: {
    horizon: "D46-D90",
    temporalResolution: "calendar-month anomaly only",
    temperatureLabels: "偏暖 if anomaly > +0.1°C; 偏冷 if anomaly < -0.1°C; otherwise 接近正常",
    precipitationLabels: "偏濕 if anomaly > +0.5 mm; 偏乾 if anomaly < -0.5 mm; otherwise 接近正常",
    missingData: "missing or duplicate month, unrecognized unit, or model mismatch is explicitly flagged; no imputation or interpolation",
    source: "Open-Meteo Seasonal Forecast API, requested monthly model ecmwf_seas5",
    caution: "monthly anomalies describe departures from model climatology; they are not daily weather forecasts, rainfall totals, rainfall probabilities, or golf playability assessments",
    exclusions: ["ERA5-Land", "SEAS5 hindcast", "station data"],
    activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
  }
};
try {
  if (regions.length !== 80) throw new Error("Expected exactly 80 registered regions; found " + regions.length);
  const batch = await fetchRegionalSeasonalBatch(regions, { concurrency: 2 });
  const summarized = batch.results.map(summarizeRegion);
  report.status = batch.status;
  report.statusCounts = batch.counts;
  report.regions = summarized;
  report.byCountry = Object.fromEntries(registry.countries.map(country => [
    country.countryCode,
    summarizeGroup(summarized.filter(row => row.countryCode === country.countryCode))
  ]));
  report.japanOkinawa = summarizeGroup(summarized.filter(row => row.japanOkinawa));
  report.summary = summarizeGroup(summarized);
  report.reviewFlags = summarized.filter(row =>
    row.monthlyCoverage.missingMonths.length > 0 ||
    row.monthlySource.modelMismatch ||
    row.trend.temperature.direction === "mixed-by-month" ||
    row.trend.precipitation.direction === "mixed-by-month" ||
    row.trend.temperature.direction === "insufficient-data" ||
    row.trend.precipitation.direction === "insufficient-data"
  ).map(row => ({
    regionId: row.id,
    countryCode: row.countryCode,
    missingMonths: row.monthlyCoverage.missingMonths,
    modelId: row.monthlySource.modelId,
    temperature: row.trend.temperature,
    precipitation: row.trend.precipitation
  }));
  report.qualityStatus = report.summary.incompleteMonthlyCoverage > 0 ||
    report.summary.modelMismatch > 0 ||
    report.summary.temperature.insufficient > 0 ||
    report.summary.precipitation.insufficient > 0
      ? "incomplete-coverage"
      : report.reviewFlags.length > 0 ? "review-required" : "pass";
} catch (error) {
  report.status = "failed";
  report.error = error instanceof Error ? error.message : String(error);
}
await mkdir(new URL("../artifacts/b2-13/", import.meta.url), { recursive: true });
await writeFile(
  new URL("../artifacts/b2-13/monthly-trends-80-region-audit.json", import.meta.url),
  JSON.stringify(report, null, 2) + "\n"
);
console.log(JSON.stringify({
  auditId: report.auditId,
  status: report.status,
  requestedRegions: report.requestedRegions,
  statusCounts: report.statusCounts ?? null,
  qualityStatus: report.qualityStatus ?? null,
  summary: report.summary ?? null,
  japanOkinawa: report.japanOkinawa ?? null,
  output: "artifacts/b2-13/monthly-trends-80-region-audit.json"
}, null, 2));
if (report.status !== "complete") process.exitCode = 1;
