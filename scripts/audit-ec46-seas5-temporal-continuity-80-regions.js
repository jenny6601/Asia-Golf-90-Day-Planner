import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fetchRegionalSeasonalBatch } from "../assets/js/regional-seasonal-provider.js";
import { restoreSeasonalAuditBatch } from "../assets/js/seasonal-audit-cache.js";

const registry = JSON.parse(await readFile(
  new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"
));
const regions = registry.countries.flatMap(country =>
  country.subregions.map(region => ({ ...region, countryCode: country.countryCode }))
);
const metadata = new Map(regions.map(region => [region.id, region]));
const runAt = new Date().toISOString();
const DAY_MS = 86400000;
const FIELDS = {
  temperatureAnomalyC: { epsilon: 0.1, unit: "°C" },
  precipitationAnomaly: { epsilon: 0.5, unit: "mm" }
};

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
function sign(value, epsilon) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "missing";
  if (value > epsilon) return "positive";
  if (value < -epsilon) return "negative";
  return "neutral";
}
function monthBounds(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  const start = month + "-01";
  const end = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
  return { start, end };
}
function overlapDays(aStart, aEnd, bStart, bEnd) {
  const start = Math.max(dateMs(aStart), dateMs(bStart));
  const end = Math.min(dateMs(aEnd), dateMs(bEnd));
  return end < start ? 0 : Math.round((end - start) / DAY_MS) + 1;
}
function weightedMonthlyValue(weekly, monthly, field) {
  const weighted = monthly.map(row => {
    const bounds = monthBounds(row.month);
    const days = overlapDays(weekly.validFrom, weekly.validTo, bounds.start, bounds.end);
    return { month: row.month, days, value: row[field] };
  }).filter(row => row.days > 0 && Number.isFinite(row.value));
  const totalDays = weighted.reduce((sum, row) => sum + row.days, 0);
  if (!totalDays) return { value: null, coveredDays: 0, components: weighted };
  return {
    value: weighted.reduce((sum, row) => sum + row.value * row.days, 0) / totalDays,
    coveredDays: totalDays,
    components: weighted
  };
}
function adjacentContinuity(rows, field) {
  const epsilon = FIELDS[field].epsilon;
  const transitions = [];
  const gaps = [];
  for (let i = 1; i < rows.length; i++) {
    const previous = rows[i - 1];
    const current = rows[i];
    const expectedNext = new Date(dateMs(previous.validTo) + DAY_MS).toISOString().slice(0, 10);
    if (current.validFrom !== expectedNext) {
      gaps.push({
        previousValidTo: previous.validTo,
        nextValidFrom: current.validFrom,
        gapDays: Math.max(0, Math.round((dateMs(current.validFrom) - dateMs(previous.validTo)) / DAY_MS) - 1)
      });
    }
    const from = sign(previous[field], epsilon);
    const to = sign(current[field], epsilon);
    if (from !== "missing" && to !== "missing") {
      transitions.push({
        fromPeriod: [previous.validFrom, previous.validTo],
        toPeriod: [current.validFrom, current.validTo],
        fromValue: previous[field] ?? null,
        toValue: current[field] ?? null,
        fromDirection: from,
        toDirection: to,
        transition: from === to ? "same-direction" :
          from === "neutral" || to === "neutral" ? "via-neutral" : "direction-reversal"
      });
    }
  }
  const reversals = transitions.filter(row => row.transition === "direction-reversal");
  const directional = rows.map(row => sign(row[field], epsilon)).filter(value => value !== "neutral" && value !== "missing");
  return {
    periodCount: rows.length,
    directionalPeriodCount: directional.length,
    positivePeriods: directional.filter(value => value === "positive").length,
    negativePeriods: directional.filter(value => value === "negative").length,
    reversalCount: reversals.length,
    reversals,
    transitions,
    gaps,
    continuityClass: rows.length < 3 ? "insufficient-periods" :
      directional.length < 2 ? "mostly-neutral-or-missing" :
      reversals.length === 0 ? "no-direction-reversal" :
      reversals.length === 1 ? "one-direction-reversal" : "multiple-direction-reversals"
  };
}
function weeklyMonthlyCompatibility(weekly, monthly, field) {
  const epsilon = FIELDS[field].epsilon;
  const comparisons = weekly.map(week => {
    const aggregate = weightedMonthlyValue(week, monthly, field);
    const weeklyDirection = sign(week[field], epsilon);
    const monthlyDirection = sign(aggregate.value, epsilon);
    let relation = "insufficient-overlap";
    if (aggregate.coveredDays > 0) {
      relation = weeklyDirection === "neutral" && monthlyDirection === "neutral" ? "both-neutral" :
        weeklyDirection === "neutral" ? "weekly-neutral" :
        monthlyDirection === "neutral" ? "monthly-neutral" :
        weeklyDirection === monthlyDirection ? "aligned" : "opposed";
    }
    return {
      week: [week.validFrom, week.validTo],
      weeklyValue: week[field] ?? null,
      weeklyDirection,
      overlapWeightedMonthlyValue: aggregate.value === null ? null : Number(aggregate.value.toFixed(4)),
      monthlyDirection,
      monthlyCoveredDays: aggregate.coveredDays,
      monthlyComponents: aggregate.components,
      relation
    };
  });
  const counts = Object.fromEntries([
    "aligned", "opposed", "both-neutral", "weekly-neutral", "monthly-neutral", "insufficient-overlap"
  ].map(key => [key, comparisons.filter(row => row.relation === key).length]));
  return { counts, comparisons };
}
function summarizeRegion(result) {
  const meta = metadata.get(result.region.id) ?? {};
  const referenceDate = localDateAt(result.region.timezone, new Date(runAt));
  const weeklyStart = leadDate(referenceDate, 17);
  const weeklyEnd = leadDate(referenceDate, 45);
  const monthlyStart = leadDate(referenceDate, 17);
  const monthlyEnd = leadDate(referenceDate, 90);
  const weekly = result.weeklySignals.filter(row =>
    row.validTo >= weeklyStart && row.validFrom <= weeklyEnd && row.validTo <= leadDate(referenceDate, 46)
  ).sort((a, b) => a.validFrom.localeCompare(b.validFrom));
  const monthly = result.monthlySignals.filter(row => {
    const bounds = monthBounds(row.month);
    return bounds.end >= monthlyStart && bounds.start <= monthlyEnd;
  }).sort((a, b) => a.month.localeCompare(b.month));
  const continuity = Object.fromEntries(Object.keys(FIELDS).map(field => [
    field, adjacentContinuity(weekly, field)
  ]));
  const compatibility = Object.fromEntries(Object.keys(FIELDS).map(field => [
    field, weeklyMonthlyCompatibility(weekly, monthly, field)
  ]));
  const gaps = [];
  for (let i = 1; i < weekly.length; i++) {
    const expected = new Date(dateMs(weekly[i - 1].validTo) + DAY_MS).toISOString().slice(0, 10);
    if (weekly[i].validFrom !== expected) gaps.push({
      previousValidTo: weekly[i - 1].validTo,
      nextValidFrom: weekly[i].validFrom
    });
  }
  const reversalTotal = Object.values(continuity).reduce((sum, row) => sum + row.reversalCount, 0);
  const opposedTotal = Object.values(compatibility).reduce((sum, row) => sum + row.counts.opposed, 0);
  const insufficientFields = Object.values(compatibility).some(row =>
    row.counts["insufficient-overlap"] > 0
  );
  const continuityClass = weekly.length < 3 || monthly.length < 2 ? "insufficient-data" :
    reversalTotal > 0 || opposedTotal > 0 ? "mixed-signals" :
    "directionally-consistent";
  return {
    id: result.region.id,
    countryCode: result.region.countryCode,
    regionName: meta.regionName ?? meta.regionDisplayName ?? meta.region ?? result.region.id,
    subregionName: meta.subregion ?? meta.label ?? result.region.id,
    japanOkinawa: result.region.countryCode === "JP" && /OKI|MIYAKO|YAEYAMA/.test(result.region.id),
    referenceDateLocal: referenceDate,
    status: result.status,
    sourceFailureReason: result.quality?.reason ?? null,
    weeklyPeriods: weekly.length,
    monthlyPeriods: monthly.length,
    weeklyRange: weekly.length ? [weekly[0].validFrom, weekly.at(-1).validTo] : [],
    monthlyRange: monthly.map(row => row.month),
    continuity,
    weeklyVsMonthly: compatibility,
    weeklyDateGaps: gaps,
    continuityClass,
    reviewNotes: [
      ...(reversalTotal ? ["EC46 adjacent weekly anomaly direction changes; may reflect evolving forecast signal, not automatically an error."] : []),
      ...(opposedTotal ? ["EC46 weekly and SEAS5 overlap-weighted monthly anomaly directions differ; retain as model/horizon uncertainty."] : []),
      ...(insufficientFields ? ["Some EC46 weeks do not overlap available SEAS5 monthly values; no imputation performed."] : []),
      ...(gaps.length ? ["Unexpected gap between returned EC46 weekly periods; investigate source coverage."] : [])
    ]
  };
}
function aggregateCountry(rows) {
  const counts = {
    regions: rows.length,
    directionallyConsistent: rows.filter(row => row.continuityClass === "directionally-consistent").length,
    mixedSignals: rows.filter(row => row.continuityClass === "mixed-signals").length,
    insufficientData: rows.filter(row => row.continuityClass === "insufficient-data").length,
    weeklyDateGapRegions: rows.filter(row => row.weeklyDateGaps.length).length
  };
  for (const field of Object.keys(FIELDS)) {
    counts[field] = {
      weeklyReversals: rows.reduce((sum, row) => sum + row.continuity[field].reversalCount, 0),
      weeklyMonthlyOpposed: rows.reduce((sum, row) => sum + row.weeklyVsMonthly[field].counts.opposed, 0),
      comparisons: rows.reduce((sum, row) => sum + row.weeklyVsMonthly[field].comparisons.length, 0)
    };
  }
  return counts;
}

const report = {
  schemaVersion: 1,
  auditId: "B2.13.4-EC46-WEEKLY-SEAS5-MONTHLY-CONTINUITY",
  runAt,
  requestedRegions: regions.length,
  status: "running",
  methodology: {
    purpose: "temporal continuity and cross-horizon directional compatibility screening; not forecast-accuracy validation",
    weeklyWindow: "D17-D45; only complete EC46 periods ending by D46 are evaluated",
    monthlyWindow: "SEAS5 monthly anomalies covering calendar months that overlap D17-D90 are retained; overlap-weighted by calendar days for comparison with EC46 weekly periods, while the user-facing long-range horizon remains D46-D90",
    fields: FIELDS,
    rules: {
      temperatureAnomalyC: "direction tolerance ±0.1°C",
      precipitationAnomaly: "direction tolerance ±0.5 mm",
      reversals: "only adjacent non-neutral weekly anomaly direction changes are counted; a neutral period does not create a direct reversal",
      weeklyMonthly: "compares anomaly directions only; different model horizons and aggregation periods are not expected to match perfectly",
      dateGaps: "reported, never filled or interpolated",
      interpretation: "a reversal or cross-horizon mismatch is an uncertainty/review signal, not proof of model error"
    },
    ec46Boundary: "D42-D45 remain without a complete EC46 weekly period when the final seven-day bucket crosses D46; no interpolation or imputation",
    exclusions: ["ERA5-Land", "SEAS5 hindcast", "station data"],
    activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
  }
};
try {
  if (regions.length !== 80) throw new Error("Expected exactly 80 registered regions; found " + regions.length);
  const sourceAudit = JSON.parse(await readFile(
    new URL("../artifacts/b2-13/ec46-seas5-80-region-audit.json", import.meta.url), "utf8"
  ));
  let batch = restoreSeasonalAuditBatch(sourceAudit);
  let results = [...batch.results];
  const retryLog = [];
  const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
  const statusRank = status => status === "complete" ? 2 : status === "partial" ? 1 : 0;
  const resultIds = new Set(results.map(row => row.region.id));
  if (resultIds.size !== 80 || regions.some(region => !resultIds.has(region.id))) {
    throw new Error("cached first-pass audit does not match the registered 80-region set");
  }
  for (let attempt = 1; attempt <= 2; attempt++) {
    const failedIds = new Set(results.filter(row => row.status !== "complete").map(row => row.region.id));
    const failedRegions = regions.filter(region => failedIds.has(region.id));
    if (!failedRegions.length) break;
    await wait(attempt * 2000);
    const retry = await fetchRegionalSeasonalBatch(failedRegions, { concurrency: 1 });
    retry.results.forEach(retried => {
      const index = results.findIndex(existing => existing.region.id === retried.region.id);
      if (index >= 0 && statusRank(retried.status) >= statusRank(results[index].status)) {
        results[index] = retried;
      }
    });
    retryLog.push({
      attempt,
      requestedRegions: failedRegions.length,
      concurrency: 1,
      retryStatusCounts: retry.counts
    });
  }
  const statusCounts = results.reduce((counts, row) => {
    counts[row.status] = (counts[row.status] ?? 0) + 1;
    return counts;
  }, {});
  const finalStatus = results.every(row => row.status === "complete") ? "complete" :
    results.some(row => row.status === "complete" || row.status === "partial") ? "partial" : "unavailable";
  batch = { ...batch, results, counts: statusCounts, status: finalStatus };
  report.retryLog = retryLog;
  const summarized = batch.results.map(summarizeRegion);
  report.status = batch.status;
  report.statusCounts = batch.counts;
  report.regions = summarized;
  report.byCountry = Object.fromEntries(registry.countries.map(country => [
    country.countryCode,
    aggregateCountry(summarized.filter(row => row.countryCode === country.countryCode))
  ]));
  report.japanOkinawa = summarized.filter(row => row.japanOkinawa);
  report.summary = {
    directionallyConsistent: summarized.filter(row => row.continuityClass === "directionally-consistent").length,
    mixedSignals: summarized.filter(row => row.continuityClass === "mixed-signals").length,
    insufficientData: summarized.filter(row => row.continuityClass === "insufficient-data").length,
    weeklyDateGapRegions: summarized.filter(row => row.weeklyDateGaps.length).length,
    temperatureWeeklyReversals: summarized.reduce((sum, row) => sum + row.continuity.temperatureAnomalyC.reversalCount, 0),
    precipitationWeeklyReversals: summarized.reduce((sum, row) => sum + row.continuity.precipitationAnomaly.reversalCount, 0),
    temperatureWeeklyMonthlyOpposed: summarized.reduce((sum, row) => sum + row.weeklyVsMonthly.temperatureAnomalyC.counts.opposed, 0),
    precipitationWeeklyMonthlyOpposed: summarized.reduce((sum, row) => sum + row.weeklyVsMonthly.precipitationAnomaly.counts.opposed, 0)
  };
  report.reviewFlags = summarized.filter(row =>
    row.continuityClass !== "directionally-consistent" || row.weeklyDateGaps.length
  ).map(row => ({
    regionId: row.id,
    countryCode: row.countryCode,
    continuityClass: row.continuityClass,
    temperatureReversals: row.continuity.temperatureAnomalyC.reversalCount,
    precipitationReversals: row.continuity.precipitationAnomaly.reversalCount,
    temperatureWeeklyMonthlyOpposed: row.weeklyVsMonthly.temperatureAnomalyC.counts.opposed,
    precipitationWeeklyMonthlyOpposed: row.weeklyVsMonthly.precipitationAnomaly.counts.opposed,
    weeklyDateGaps: row.weeklyDateGaps.length,
    reviewNotes: row.reviewNotes
  }));
  report.qualityStatus = report.summary.weeklyDateGapRegions > 0 ? "review-required" :
    report.summary.insufficientData > 0 ? "incomplete-coverage" : "complete";
} catch (error) {
  report.status = "failed";
  report.error = error instanceof Error ? error.message : String(error);
}
await mkdir(new URL("../artifacts/b2-13/", import.meta.url), { recursive: true });
await writeFile(
  new URL("../artifacts/b2-13/ec46-seas5-temporal-continuity-80-region-audit.json", import.meta.url),
  JSON.stringify(report, null, 2) + "\n"
);
console.log(JSON.stringify({
  auditId: report.auditId,
  status: report.status,
  requestedRegions: report.requestedRegions,
  statusCounts: report.statusCounts ?? null,
  qualityStatus: report.qualityStatus ?? null,
  retryLog: report.retryLog ?? [],
  summary: report.summary ?? null,
  japanOkinawaRegions: report.japanOkinawa?.length ?? null,
  reviewFlags: report.reviewFlags?.length ?? null,
  output: "artifacts/b2-13/ec46-seas5-temporal-continuity-80-region-audit.json"
}, null, 2));
if (report.status !== "complete") process.exitCode = 1;
