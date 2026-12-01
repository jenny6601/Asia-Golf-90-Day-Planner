import { mkdir, readFile, writeFile } from "node:fs/promises";
import { restoreSeasonalAuditBatch } from "../assets/js/seasonal-audit-cache.js";

const registry = JSON.parse(await readFile(
  new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"
));
const regions = registry.countries.flatMap(country =>
  country.subregions.map(region => ({ ...region, countryCode: country.countryCode }))
);
const runAt = new Date().toISOString();
const DAY_MS = 86400000;
const WEEKLY_FIELDS = ["temperatureAnomalyC", "precipitationAnomaly", "precipitationEfi"];
const MONTHLY_FIELDS = ["temperatureAnomalyC", "precipitationAnomaly"];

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
function stats(rows, field) {
  const values = rows.map(row => row[field]).filter(value =>
    typeof value === "number" && Number.isFinite(value)
  );
  return {
    validValues: values.length,
    missingValues: rows.length - values.length,
    min: values.length ? Math.min(...values) : null,
    max: values.length ? Math.max(...values) : null,
    mean: values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4)) : null
  };
}
function unitCounts(rows, field) {
  const units = rows.map(row => field === "precipitationAnomaly"
    ? row.precipitationAnomalyUnit ?? "missing"
    : field === "temperatureAnomalyC"
      ? row.sourceEvidence?.temperatureAnomalyInputUnit ?? "missing"
      : "dimensionless");
  return Object.fromEntries([...new Set(units)].sort().map(unit =>
    [unit, units.filter(value => value === unit).length]
  ));
}
function summarizeRegion(result) {
  const referenceDate = localDateAt(result.region.timezone, new Date(runAt));
  const weeklyTargetCandidates = result.weeklySignals.filter(row =>
    row.validTo >= leadDate(referenceDate, 17) && row.validFrom <= leadDate(referenceDate, 45)
  );
  // EC46 runs to D46, but a weekly bucket crossing D46 cannot be treated
  // as a complete seven-day model signal. Keep it visible as a boundary row.
  const ec46LastDate = leadDate(referenceDate, 46);
  const weeklyBoundaryPeriods = weeklyTargetCandidates.filter(row => row.validTo > ec46LastDate);
  const weeklyTarget = weeklyTargetCandidates.filter(row => row.validTo <= ec46LastDate);
  const monthlyTarget = result.monthlySignals.filter(row => {
    const monthStart = row.month + "-01";
    const monthEnd = new Date(Date.UTC(Number(row.month.slice(0, 4)), Number(row.month.slice(5, 7)), 0))
      .toISOString().slice(0, 10);
    return monthEnd >= leadDate(referenceDate, 46) && monthStart <= leadDate(referenceDate, 90);
  });
  const summarize = (rows, fields, periodKey) => ({
    periods: rows.length,
    fields: Object.fromEntries(fields.map(field => {
      const fieldStats = stats(rows, field);
      return [field, {
        ...fieldStats,
        units: unitCounts(rows, field),
        missingPeriods: rows.filter(row => row[field] === null || row[field] === undefined)
          .map(row => row[periodKey])
      }];
    }))
  });
  const weekly = summarize(weeklyTarget, WEEKLY_FIELDS, "validFrom");
  weekly.boundaryPeriodsExcluded = weeklyBoundaryPeriods.length;
  weekly.boundaryPeriods = weeklyBoundaryPeriods.map(row => ({
    validFrom: row.validFrom, validTo: row.validTo,
    reason: "weekly-period-exceeds-EC46-D46-horizon"
  }));
  const monthly = summarize(monthlyTarget, MONTHLY_FIELDS, "month");
  const flags = [];
  for (const [horizon, block] of [["weekly", weekly], ["monthly", monthly]]) {
    for (const field of Object.keys(block.fields)) {
      if (!block.fields[field].validValues) flags.push(horizon + "-no-" + field);
      else if (block.fields[field].missingValues > 0) flags.push(horizon + "-partial-" + field);
      if (field === "precipitationAnomaly" &&
          Object.keys(block.fields[field].units).some(unit => unit === "missing")) {
        flags.push(horizon + "-precipitation-unit-missing");
      }
    }
  }
  return {
    region: result.region,
    referenceDateLocal: referenceDate,
    status: result.status,
    modelId: result.modelId,
    sourceEvidence: result.sourceEvidence,
    weekly,
    monthly,
    flags
  };
}
function aggregate(rows, countryCode = null) {
  const selected = countryCode ? rows.filter(row => row.region.countryCode === countryCode) : rows;
  const merge = horizon => {
    const periodCount = selected.reduce((sum, row) => sum + row[horizon].periods, 0);
    const fields = {};
    const fieldNames = horizon === "weekly" ? WEEKLY_FIELDS : MONTHLY_FIELDS;
    for (const field of fieldNames) {
      const source = selected.map(row => row[horizon].fields[field]);
      const values = source.filter(item => item.validValues > 0);
      const weightedCount = source.reduce((sum, item) => sum + item.validValues, 0);
      const weightedMean = weightedCount
        ? source.reduce((sum, item) => sum + (item.mean ?? 0) * item.validValues, 0) / weightedCount
        : null;
      fields[field] = {
        validValues: weightedCount,
        missingValues: source.reduce((sum, item) => sum + item.missingValues, 0),
        min: values.length ? Math.min(...values.map(item => item.min)) : null,
        max: values.length ? Math.max(...values.map(item => item.max)) : null,
        mean: weightedMean === null ? null : Number(weightedMean.toFixed(4)),
        units: source.reduce((totals, item) => {
          for (const [unit, count] of Object.entries(item.units)) {
            totals[unit] = (totals[unit] ?? 0) + count;
          }
          return totals;
        }, {})
      };
    }
    return { periods: periodCount, fields };
  };
  return {
    regions: selected.length,
    completeRegions: selected.filter(row => row.status === "complete").length,
    weekly: merge("weekly"),
    monthly: merge("monthly")
  };
}

const report = {
  schemaVersion: 1,
  auditId: "B2.13.2-REAL-SEASONAL-SIGNAL-QUALITY",
  runAt,
  requestedRegions: regions.length,
  requestedProviderCalls: regions.length * 2,
  status: "running",
  activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
};
try {
  if (regions.length !== 80) throw new Error("Expected exactly 80 registered regions; found " + regions.length);
  const sourceAudit = JSON.parse(await readFile(\n    new URL("../artifacts/b2-13/ec46-seas5-80-region-audit.json", import.meta.url), "utf8"\n  ));\n  const batch = restoreSeasonalAuditBatch(sourceAudit);
  const summarized = batch.results.map(summarizeRegion);
  report.status = batch.status;
  report.statusCounts = batch.counts;
  report.byCountry = Object.fromEntries(registry.countries.map(country => [
    country.countryCode, aggregate(summarized, country.countryCode)
  ]));
  report.allRegions = aggregate(summarized);
  report.regions = summarized;
  report.qualityFlags = summarized.flatMap(row =>
    row.flags.map(flag => ({ regionId: row.region.id, flag }))
  );
  report.qualityStatus = report.qualityFlags.length ? "review-required" : "pass";
  report.coveragePolicy = {
    weeklyModel: "EC46",
    weeklyTargetLeadDays: "D17-D45",
    ec46MaximumLeadDay: 46,
    rule: "Only complete seven-day periods ending on or before D46 count as usable EC46 weekly signals; a period crossing D46 is recorded as an expected horizon boundary, not imputed or treated as a complete week."
  };
} catch (error) {
  report.status = "failed";
  report.error = error instanceof Error ? error.message : String(error);
}
const outputDir = new URL("../artifacts/b2-13/", import.meta.url);
await mkdir(outputDir, { recursive: true });
await writeFile(
  new URL("../artifacts/b2-13/seasonal-signal-quality-80-region-audit.json", import.meta.url),
  JSON.stringify(report, null, 2) + "\n"
);
console.log(JSON.stringify({
  auditId: report.auditId,
  status: report.status,
  requestedRegions: report.requestedRegions,
  statusCounts: report.statusCounts ?? null,
  qualityFlags: report.qualityFlags?.length ?? null,
  output: "artifacts/b2-13/seasonal-signal-quality-80-region-audit.json"
}, null, 2));
if (report.status !== "complete") process.exitCode = 1;
