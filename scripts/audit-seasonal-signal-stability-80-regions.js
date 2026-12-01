import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fetchRegionalSeasonalBatch } from "../assets/js/regional-seasonal-provider.js";
import {
  classifySeasonalField,
  classifySeasonalRegion,
  buildSeasonalHorizonCoverage,
  seasonalSignalEpsilon
} from "../assets/js/seasonal-signal-confidence.js";

const registry = JSON.parse(await readFile(
  new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"
));
const regions = registry.countries.flatMap(country =>
  country.subregions.map(region => ({ ...region, countryCode: country.countryCode }))
);
const metadata = new Map(regions.map(region => [region.id, region]));
const runAt = new Date().toISOString();
const DAY_MS = 86400000;
const FIELDS = ["temperatureAnomalyC", "precipitationAnomaly"];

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
function dateMs(value) {
  return Date.parse(value + "T00:00:00Z");
}
function monthBounds(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  return {
    start: month + "-01",
    end: new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10)
  };
}
function overlapDays(aStart, aEnd, bStart, bEnd) {
  const start = Math.max(dateMs(aStart), dateMs(bStart));
  const end = Math.min(dateMs(aEnd), dateMs(bEnd));
  return end < start ? 0 : Math.round((end - start) / DAY_MS) + 1;
}
function direction(value, epsilon) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "missing";
  if (value > epsilon) return "positive";
  if (value < -epsilon) return "negative";
  return "neutral";
}
function weightedMonthly(week, monthly, field) {
  const components = monthly.map(row => {
    const bounds = monthBounds(row.month);
    return {
      month: row.month,
      overlapDays: overlapDays(week.validFrom, week.validTo, bounds.start, bounds.end),
      value: row[field]
    };
  }).filter(row => row.overlapDays > 0 && Number.isFinite(row.value));
  const days = components.reduce((sum, row) => sum + row.overlapDays, 0);
  return {
    value: days ? components.reduce((sum, row) => sum + row.value * row.overlapDays, 0) / days : null,
    coveredDays: days,
    components
  };
}
function countWeeklyReversals(rows, field) {
  const epsilon = seasonalSignalEpsilon(field);
  const directions = rows.map(row => direction(row[field], epsilon));
  let count = 0;
  for (let i = 1; i < directions.length; i++) {
    const a = directions[i - 1], b = directions[i];
    if (a !== "missing" && b !== "missing" && a !== "neutral" && b !== "neutral" && a !== b) count++;
  }
  return count;
}
function summarizeField(field, weekly, monthly, status) {
  const epsilon = seasonalSignalEpsilon(field);
  const comparisons = weekly.map(week => {
    const weighted = weightedMonthly(week, monthly, field);
    const weeklyDirection = direction(week[field], epsilon);
    const monthlyDirection = direction(weighted.value, epsilon);
    const relation = weighted.coveredDays === 0 ? "insufficient-overlap" :
      weeklyDirection === "neutral" || monthlyDirection === "neutral" ? "neutral" :
      weeklyDirection === monthlyDirection ? "aligned" : "opposed";
    return {
      week: [week.validFrom, week.validTo],
      weeklyValue: week[field] ?? null,
      weeklyDirection,
      overlapWeightedMonthlyValue: weighted.value === null ? null : Number(weighted.value.toFixed(4)),
      monthlyDirection,
      monthlyCoveredDays: weighted.coveredDays,
      relation
    };
  });
  const reversalCount = countWeeklyReversals(weekly, field);
  const opposedCount = comparisons.filter(row => row.relation === "opposed").length;
  const insufficientOverlapCount = comparisons.filter(row => row.relation === "insufficient-overlap").length;
  const neutralCount = comparisons.filter(row => row.relation === "neutral").length;
  const classification = classifySeasonalField({
    weeklyPeriods: weekly.length,
    monthlyPeriods: monthly.length,
    reversalCount,
    opposedCount,
    insufficientOverlapCount,
    status
  });
  return {
    classification: classification.classification,
    label: classification.label,
    reason: classification.reason,
    epsilon,
    weeklyPeriods: weekly.length,
    monthlyPeriods: monthly.length,
    reversalCount,
    opposedCount,
    neutralComparisons: neutralCount,
    insufficientOverlapCount,
    comparisons
  };
}
function summarizeRegion(result) {
  const meta = metadata.get(result.region.id) ?? {};
  const referenceDate = localDateAt(result.region.timezone, new Date(runAt));
  const weeklyStart = leadDate(referenceDate, 17);
  const weeklyEnd = leadDate(referenceDate, 41);
  const monthlyStart = leadDate(referenceDate, 17);
  const monthlyEnd = leadDate(referenceDate, 90);
  const weekly = result.weeklySignals.filter(row =>
    row.validTo >= weeklyStart && row.validFrom <= weeklyEnd &&
    row.validTo <= leadDate(referenceDate, 46)
  ).sort((a, b) => a.validFrom.localeCompare(b.validFrom));
  const monthly = result.monthlySignals.filter(row => {
    const bounds = monthBounds(row.month);
    return bounds.end >= monthlyStart && bounds.start <= monthlyEnd;
  }).sort((a, b) => a.month.localeCompare(b.month));
  const fields = Object.fromEntries(FIELDS.map(field => [
    field, summarizeField(field, weekly, monthly, result.status)
  ]));
  const overall = classifySeasonalRegion(fields);
  return {
    id: result.region.id,
    countryCode: result.region.countryCode,
    regionName: meta.regionName ?? meta.regionDisplayName ?? meta.region ?? result.region.id,
    subregionName: meta.subregion ?? meta.label ?? result.region.id,
    japanOkinawa: result.region.countryCode === "JP" && /OKI|MIYAKO|YAEYAMA/.test(result.region.id),
    referenceDateLocal: referenceDate,
    sourceStatus: result.status,
    sourceFailureReason: result.quality?.reason ?? null,
    weeklyRange: weekly.length ? [weekly[0].validFrom, weekly.at(-1).validTo] : [],
    monthlyRange: monthly.map(row => row.month),
    weeklyPeriods: weekly.length,
    monthlyPeriods: monthly.length,
    horizonCoverage: buildSeasonalHorizonCoverage(referenceDate),
    fields,
    overall
  };
}
function summarizeGroup(rows) {
  const result = { regions: rows.length };
  for (const field of FIELDS) {
    result[field] = {
      directionallyStable: rows.filter(row => row.fields[field].classification === "directionally-stable").length,
      mixedSignals: rows.filter(row => row.fields[field].classification === "mixed-signals").length,
      insufficientData: rows.filter(row => row.fields[field].classification === "insufficient-data").length,
      weeklyReversals: rows.reduce((sum, row) => sum + row.fields[field].reversalCount, 0),
      weeklyMonthlyOpposed: rows.reduce((sum, row) => sum + row.fields[field].opposedCount, 0)
    };
  }
  result.overall = {
    directionallyStable: rows.filter(row => row.overall.classification === "directionally-stable").length,
    mixedSignals: rows.filter(row => row.overall.classification === "mixed-signals").length,
    insufficientData: rows.filter(row => row.overall.classification === "insufficient-data").length
  };
  return result;
}

const report = {
  schemaVersion: 1,
  auditId: "B2.13.5-80-REGION-SEASONAL-SIGNAL-STABILITY",
  runAt,
  requestedRegions: regions.length,
  status: "running",
  methodology: {
    purpose: "separate temperature and precipitation signal stability classification; not forecast-accuracy validation and not a probabilistic confidence score",
    weeklyHorizon: "D17-D41, complete EC46 weekly periods only",
    monthlyHorizon: "SEAS5 calendar-month anomalies overlapping D17-D90; used for directional cross-horizon comparison, with user-facing long-range trend remaining D46-D90",
    epsilon: {
      temperatureAnomalyC: seasonalSignalEpsilon("temperatureAnomalyC"),
      precipitationAnomalyMm: seasonalSignalEpsilon("precipitationAnomaly")
    },
    classification: {
      "directionally-stable": "complete coverage, no adjacent non-neutral weekly reversal, and no opposed EC46/SEAS5 directional comparison",
      "mixed-signals": "complete coverage but at least one weekly reversal or cross-horizon opposed comparison",
      "insufficient-data": "source, weekly/monthly coverage, or overlap incomplete; never impute"
    },
    caution: "classification describes internal signal stability only; it does not measure actual forecast accuracy or golf playability",
    horizonCoverage: null,
    exclusions: ["ERA5-Land", "SEAS5 hindcast", "station data"],
    activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
  }
};
try {
  if (regions.length !== 80) throw new Error("Expected exactly 80 registered regions; found " + regions.length);
  const batch = await fetchRegionalSeasonalBatch(regions, { concurrency: 4 });
  const summarized = batch.results.map(summarizeRegion);
  report.status = batch.status;
  report.statusCounts = batch.counts;
  report.regions = summarized;
  report.byCountry = Object.fromEntries(registry.countries.map(country => [
    country.countryCode,
    summarizeGroup(summarized.filter(row => row.countryCode === country.countryCode))
  ]));
  report.japanOkinawa = summarizeGroup(summarized.filter(row => row.japanOkinawa));
  const referenceDate = summarized[0]?.referenceDateLocal ?? runAt.slice(0, 10);
  report.methodology.horizonCoverage = buildSeasonalHorizonCoverage(referenceDate);
  report.summary = summarizeGroup(summarized);
  report.reviewFlags = summarized.filter(row =>
    row.overall.classification !== "directionally-stable"
  ).map(row => ({
    regionId: row.id,
    countryCode: row.countryCode,
    overall: row.overall,
    temperature: {
      classification: row.fields.temperatureAnomalyC.classification,
      reversals: row.fields.temperatureAnomalyC.reversalCount,
      opposed: row.fields.temperatureAnomalyC.opposedCount
    },
    precipitation: {
      classification: row.fields.precipitationAnomaly.classification,
      reversals: row.fields.precipitationAnomaly.reversalCount,
      opposed: row.fields.precipitationAnomaly.opposedCount
    }
  }));
  report.qualityStatus = report.summary.overall.insufficientData > 0 ? "incomplete-coverage" :
    report.summary.overall.mixedSignals > 0 ? "review-required" : "pass";
} catch (error) {
  report.status = "failed";
  report.error = error instanceof Error ? error.message : String(error);
}
await mkdir(new URL("../artifacts/b2-13/", import.meta.url), { recursive: true });
await writeFile(
  new URL("../artifacts/b2-13/seasonal-signal-stability-80-region-audit.json", import.meta.url),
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
  output: "artifacts/b2-13/seasonal-signal-stability-80-region-audit.json"
}, null, 2));
if (report.status !== "complete") process.exitCode = 1;
