import { mkdir, readFile, writeFile } from "node:fs/promises";
import { restoreSeasonalAuditBatch } from "../assets/js/seasonal-audit-cache.js";

const registry = JSON.parse(await readFile(
  new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"
));
const regions = registry.countries.flatMap(country =>
  country.subregions.map(region => ({ ...region, countryCode: country.countryCode }))
);
const regionMeta = new Map(regions.map(region => [region.id, region]));
const runAt = new Date().toISOString();
const DAY_MS = 86400000;
const WEEKLY_FIELDS = ["temperatureAnomalyC", "precipitationAnomaly", "precipitationEfi"];
const MONTHLY_FIELDS = ["temperatureAnomalyC", "precipitationAnomaly"];
const EPSILON = { temperatureAnomalyC: 0.1, precipitationAnomaly: 0.5, precipitationEfi: 0.2 };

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
function finiteValues(rows, field) {
  return rows.map(row => row[field]).filter(value => typeof value === "number" && Number.isFinite(value));
}
function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return { count: 0, min: null, p10: null, median: null, mean: null, p90: null, max: null };
  const quantile = p => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
  return {
    count: sorted.length,
    min: sorted[0],
    p10: quantile(0.1),
    median: quantile(0.5),
    mean: Number((sorted.reduce((sum, value) => sum + value, 0) / sorted.length).toFixed(4)),
    p90: quantile(0.9),
    max: sorted[sorted.length - 1]
  };
}
function direction(value, epsilon) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "missing";
  if (value > epsilon) return "positive";
  if (value < -epsilon) return "negative";
  return "near-zero";
}
function classifyPrecipitationPairs(rows) {
  const counts = { aligned: 0, opposed: 0, anomalyNearZero: 0, efiNearZero: 0, bothNearZero: 0, missing: 0 };
  const pairs = rows.map(row => {
    const anomaly = direction(row.precipitationAnomaly, EPSILON.precipitationAnomaly);
    const efi = direction(row.precipitationEfi, EPSILON.precipitationEfi);
    let relation = "missing";
    if (anomaly === "near-zero" && efi === "near-zero") relation = "bothNearZero";
    else if (anomaly === "near-zero") relation = "anomalyNearZero";
    else if (efi === "near-zero") relation = "efiNearZero";
    else if (anomaly === "missing" || efi === "missing") relation = "missing";
    else relation = anomaly === efi ? "aligned" : "opposed";
    counts[relation]++;
    return {
      validFrom: row.validFrom, validTo: row.validTo,
      precipitationAnomalyMm: row.precipitationAnomaly ?? null,
      precipitationEfi: row.precipitationEfi ?? null,
      anomalyDirection: anomaly, efiDirection: efi, relation
    };
  });
  return { counts, pairs };
}
function summarizeRegion(result) {
  const meta = regionMeta.get(result.region.id) ?? {};
  const referenceDate = localDateAt(result.region.timezone, new Date(runAt));
  const weekly = result.weeklySignals.filter(row =>
    row.validTo >= leadDate(referenceDate, 17) &&
    row.validFrom <= leadDate(referenceDate, 45) &&
    row.validTo <= leadDate(referenceDate, 46)
  );
  const monthly = result.monthlySignals.filter(row => {
    const monthStart = row.month + "-01";
    const monthEnd = new Date(Date.UTC(Number(row.month.slice(0, 4)), Number(row.month.slice(5, 7)), 0))
      .toISOString().slice(0, 10);
    return monthEnd >= leadDate(referenceDate, 46) && monthStart <= leadDate(referenceDate, 90);
  });
  const weeklyStats = Object.fromEntries(WEEKLY_FIELDS.map(field => [
    field, stats(finiteValues(weekly, field))
  ]));
  const monthlyStats = Object.fromEntries(MONTHLY_FIELDS.map(field => [
    field, stats(finiteValues(monthly, field))
  ]));
  const precipitation = classifyPrecipitationPairs(weekly);
  return {
    id: result.region.id,
    countryCode: result.region.countryCode,
    regionName: meta.regionName ?? meta.region ?? meta.regionDisplayName ?? result.region.id,
    subregionName: meta.subregion ?? meta.label ?? meta.regionDisplayName ?? result.region.id,
    japanOkinawa: result.region.countryCode === "JP" && result.region.id.startsWith("JP-OKI-"),
    referenceDateLocal: referenceDate,
    status: result.status,
    weeklyPeriods: weekly.length,
    monthlyPeriods: monthly.length,
    weekly: weeklyStats,
    monthly: monthlyStats,
    precipitationDirection: precipitation,
    weeklyTemperatureDirection: weekly.map(row => ({
      validFrom: row.validFrom, validTo: row.validTo,
      anomalyC: row.temperatureAnomalyC ?? null,
      direction: direction(row.temperatureAnomalyC, EPSILON.temperatureAnomalyC)
    })),
    monthlyTemperatureDirection: monthly.map(row => ({
      month: row.month,
      anomalyC: row.temperatureAnomalyC ?? null,
      direction: direction(row.temperatureAnomalyC, EPSILON.temperatureAnomalyC)
    }))
  };
}
function countrySummary(rows) {
  const summarize = (horizon, fields) => Object.fromEntries(fields.map(field => {
    const regionalMedians = rows.map(row => row[horizon][field].median)
      .filter(value => typeof value === "number" && Number.isFinite(value));
    return [field, {
      regionCount: regionalMedians.length,
      acrossRegionMedian: stats(regionalMedians).median,
      acrossRegionMean: stats(regionalMedians).mean,
      minimumRegionalMedian: regionalMedians.length ? Math.min(...regionalMedians) : null,
      maximumRegionalMedian: regionalMedians.length ? Math.max(...regionalMedians) : null
    }];
  }));
  const pairTotals = rows.reduce((total, row) => {
    for (const [key, value] of Object.entries(row.precipitationDirection.counts)) total[key] += value;
    return total;
  }, { aligned: 0, opposed: 0, anomalyNearZero: 0, efiNearZero: 0, bothNearZero: 0, missing: 0 });
  return {
    regions: rows.length,
    weekly: summarize("weekly", WEEKLY_FIELDS),
    monthly: summarize("monthly", MONTHLY_FIELDS),
    weeklyPrecipitationAnomalyVsEfi: pairTotals
  };
}
function extremes(rows, horizon, field) {
  const usable = rows.filter(row => Number.isFinite(row[horizon][field].median));
  const sorted = [...usable].sort((a, b) => a[horizon][field].median - b[horizon][field].median);
  return {
    lowestFive: sorted.slice(0, 5).map(row => ({
      id: row.id, countryCode: row.countryCode, regionName: row.regionName,
      median: row[horizon][field].median
    })),
    highestFive: sorted.slice(-5).reverse().map(row => ({
      id: row.id, countryCode: row.countryCode, regionName: row.regionName,
      median: row[horizon][field].median
    }))
  };
}

const report = {
  schemaVersion: 1,
  auditId: "B2.13.3-80-REGION-SEASONAL-CONSISTENCY",
  runAt,
  requestedRegions: regions.length,
  status: "running",
  interpretation: {
    purpose: "regional signal plausibility and internal consistency only; not forecast-accuracy validation",
    temperatureNearZeroEpsilonC: EPSILON.temperatureAnomalyC,
    precipitationNearZeroEpsilonMm: EPSILON.precipitationAnomaly,
    precipitationEfiNearZeroEpsilon: EPSILON.precipitationEfi,
    epsilonNote: "Near-zero bands are comparison tolerances to avoid treating tiny numerical differences as meaningful direction; they are not golf-playability or meteorological impact thresholds.",
    precipitationNote: "Precipitation anomaly indicates wetter/drier than the model climate; EFI indicates unusualness relative to model climate, not rainfall amount or probability. EFI within ±0.2 is treated as near-zero for direction comparison; this is a screening tolerance, not a calibrated impact threshold. A mismatch is flagged for review, not automatically treated as an error.",
    precipitationMagnitudeNote: "Precipitation anomalies are expressed in mm over each model period. Absolute amounts are not directly comparable across regions with different rainfall climatologies; use regional direction and context, not a cross-country wet/dry ranking.",
    monthlyEfi: "Not evaluated because monthly EFI is not provided in the current monthly response.",
    activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
  }
};
try {
  if (regions.length !== 80) throw new Error("Expected exactly 80 registered regions; found " + regions.length);
  const sourceAudit = JSON.parse(await readFile(\n    new URL("../artifacts/b2-13/ec46-seas5-80-region-audit.json", import.meta.url), "utf8"\n  ));\n  const batch = restoreSeasonalAuditBatch(sourceAudit);
  const summarized = batch.results.map(summarizeRegion);
  report.status = batch.status;
  report.statusCounts = batch.counts;
  report.regions = summarized;
  report.byCountry = Object.fromEntries(registry.countries.map(country => [
    country.countryCode,
    countrySummary(summarized.filter(row => row.countryCode === country.countryCode))
  ]));
  report.japanOkinawa = {
    regions: summarized.filter(row => row.japanOkinawa),
    summary: countrySummary(summarized.filter(row => row.japanOkinawa))
  };
  report.extremes = {
    weeklyTemperatureAnomaly: extremes(summarized, "weekly", "temperatureAnomalyC"),
    weeklyPrecipitationAnomaly: extremes(summarized, "weekly", "precipitationAnomaly"),
    monthlyTemperatureAnomaly: extremes(summarized, "monthly", "temperatureAnomalyC"),
    monthlyPrecipitationAnomaly: extremes(summarized, "monthly", "precipitationAnomaly")
  };
  report.reviewFlags = summarized.flatMap(row => {
    const flags = [];
    const pairs = row.precipitationDirection.counts;
    if (pairs.opposed > 0) flags.push({
      type: "precipitation-anomaly-efi-direction-mismatch",
      periods: pairs.opposed,
      note: "Review the pair and source context; do not infer that either signal is wrong."
    });
    if (row.weeklyPeriods < 4) flags.push({
      type: "weekly-ec46-period-count-below-four",
      periods: row.weeklyPeriods
    });
    if (row.monthlyPeriods < 2) flags.push({
      type: "monthly-seas5-period-count-below-two",
      periods: row.monthlyPeriods
    });
    return flags.map(flag => ({ regionId: row.id, countryCode: row.countryCode, ...flag }));
  });
  report.qualityStatus = report.reviewFlags.length ? "review-required" : "pass";
} catch (error) {
  report.status = "failed";
  report.error = error instanceof Error ? error.message : String(error);
}
await mkdir(new URL("../artifacts/b2-13/", import.meta.url), { recursive: true });
await writeFile(
  new URL("../artifacts/b2-13/seasonal-consistency-80-region-audit.json", import.meta.url),
  JSON.stringify(report, null, 2) + "\n"
);
console.log(JSON.stringify({
  auditId: report.auditId,
  status: report.status,
  requestedRegions: report.requestedRegions,
  statusCounts: report.statusCounts ?? null,
  qualityStatus: report.qualityStatus ?? null,
  reviewFlags: report.reviewFlags?.length ?? null,
  japanOkinawaRegions: report.japanOkinawa?.regions?.length ?? null,
  output: "artifacts/b2-13/seasonal-consistency-80-region-audit.json"
}, null, 2));
if (report.status !== "complete") process.exitCode = 1;
