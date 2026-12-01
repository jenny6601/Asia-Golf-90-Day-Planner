import { mkdir, writeFile } from "node:fs/promises";
import { readFile } from "node:fs/promises";
import { fetchRegionalSeasonalBatch } from "../assets/js/regional-seasonal-provider.js";

const registry = JSON.parse(await readFile(
  new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"
));
const regions = registry.countries.flatMap(country =>
  country.subregions.map(region => ({ ...region, countryCode: country.countryCode }))
);
const runAt = new Date().toISOString();
const DAY_MS = 86400000;
function localDateAt(timezone, instant) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}
function leadDate(referenceDate, lead) {
  return new Date(Date.parse(referenceDate + "T00:00:00Z") + (lead - 1) * DAY_MS)
    .toISOString().slice(0, 10);
}

async function fetchModelMetadata(model) {
  const metadataUrl = "https://api.open-meteo.com/data/" + model + "/static/meta.json";
  try {
    const response = await fetch(metadataUrl);
    if (!response.ok) return {
      model, status: "unavailable", httpStatus: response.status,
      metadataUrl, fetchedAt: new Date().toISOString()
    };
    const payload = await response.json();
    const asIso = value => Number.isFinite(value) ? new Date(value * 1000).toISOString() : null;
    return {
      model, status: "available", metadataUrl,
      fetchedAt: new Date().toISOString(),
      lastRunInitialisationTime: asIso(payload.last_run_initialisation_time),
      lastRunModificationTime: asIso(payload.last_run_modification_time),
      lastRunAvailabilityTime: asIso(payload.last_run_availability_time),
      temporalResolutionSeconds: payload.temporal_resolution_seconds ?? null,
      updateIntervalSeconds: payload.update_interval_seconds ?? null,
      raw: payload
    };
  } catch (error) {
    return {
      model, status: "unavailable", metadataUrl,
      fetchedAt: new Date().toISOString(),
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

function summarizeRegion(row) {
  const referenceDateLocal = localDateAt(row.region.timezone, new Date(runAt));
  const weekly = Array.isArray(row.weeklySignals) ? row.weeklySignals : [];
  const monthly = Array.isArray(row.monthlySignals) ? row.monthlySignals : [];
  const weeklyCovered = [];
  for (let lead = 17; lead <= 45; lead++) {
    const date = leadDate(referenceDateLocal, lead);
    if (weekly.some(period => period.validFrom <= date && date <= period.validTo)) weeklyCovered.push(lead);
  }
  const monthlyCovered = [];
  for (let lead = 46; lead <= 90; lead++) {
    const date = leadDate(referenceDateLocal, lead);
    if (monthly.some(period => period.month === date.slice(0, 7))) monthlyCovered.push(lead);
  }
  return {
    region: row.region,
    referenceDateLocal,
    status: row.status,
    provider: row.provider ?? null,
    modelId: row.modelId ?? null,
    fetchedAt: row.fetchedAt ?? null,
    sourceEvidence: row.sourceEvidence ?? null,
    weeklySignals: weekly,
    monthlySignals: monthly,
    weekly: {
      periodsReturned: weekly.length,
      periods: weekly.map(period => ({ validFrom: period.validFrom, validTo: period.validTo })),
      leadDaysCovered: weeklyCovered.length,
      expectedLeadDays: 29,
      coveragePct: Math.round(weeklyCovered.length / 29 * 10000) / 100,
      missingLeadDays: Array.from({ length: 29 }, (_, i) => i + 17).filter(day => !weeklyCovered.includes(day))
    },
    monthly: {
      periodsReturned: monthly.length,
      periods: monthly.map(period => period.month),
      leadDaysCovered: monthlyCovered.length,
      expectedLeadDays: 45,
      coveragePct: Math.round(monthlyCovered.length / 45 * 10000) / 100,
      missingLeadDays: Array.from({ length: 45 }, (_, i) => i + 46).filter(day => !monthlyCovered.includes(day))
    },
    quality: row.quality ?? {}
  };
}

const outputDir = new URL("../artifacts/b2-13/", import.meta.url);
await mkdir(outputDir, { recursive: true });
let report;
try {
  if (regions.length !== 80) throw new Error("Registry must contain exactly 80 subregions; found " + regions.length);
  const [ec46Metadata, seas5Metadata] = await Promise.all([
    fetchModelMetadata("ecmwf_ec46"),
    fetchModelMetadata("ecmwf_seas5")
  ]);
  const batch = await fetchRegionalSeasonalBatch(regions, { concurrency: 4 });
  const summarized = batch.results.map(summarizeRegion);
  const byCountry = Object.fromEntries(registry.countries.map(country => {
    const countryRows = summarized.filter(row => row.region.countryCode === country.countryCode);
    return [country.countryCode, {
      regions: countryRows.length,
      complete: countryRows.filter(row => row.status === "complete").length,
      partial: countryRows.filter(row => row.status === "partial").length,
      unavailable: countryRows.filter(row => row.status === "unavailable").length
    }];
  }));
  report = {
    schemaVersion: 1,
    auditId: "B2.13.1-REAL-EC46-SEAS5-80-REGIONS",
    runAt,
    requestedRegions: 80,
    requestedProviderCalls: 160,
    models: {
      weekly: "ecmwf_ec46",
      monthly: "ecmwf_seas5",
      ec46DocumentedRefresh: "daily around 20:30 UTC",
      seas5DocumentedRefresh: "monthly on day 5",
      ec46Metadata,
      seas5Metadata,
      issueTimePolicy: "Model initialization, modification and availability timestamps are read from Open-Meteo model metadata when that metadata endpoint is available; API fetchedAt is recorded separately."
    },
    byCountry,
    statusCounts: batch.counts,
    status: batch.status,
    regions: summarized,
    activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
  };
} catch (error) {
  report = {
    schemaVersion: 1,
    auditId: "B2.13.1-REAL-EC46-SEAS5-80-REGIONS",
    runAt,
    requestedRegions: regions.length,
    status: "failed",
    error: error instanceof Error ? error.message : String(error),
    activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
  };
}
const outputPath = new URL("../artifacts/b2-13/ec46-seas5-80-region-audit.json", import.meta.url);
await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({
  auditId: report.auditId,
  status: report.status,
  requestedRegions: report.requestedRegions,
  statusCounts: report.statusCounts ?? null,
  output: "artifacts/b2-13/ec46-seas5-80-region-audit.json"
}, null, 2));
if (report.status === "failed") process.exitCode = 1;
