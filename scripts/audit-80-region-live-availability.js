import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fetchRegionalSeasonalBatch } from "../assets/js/regional-seasonal-provider.js";

const registry = JSON.parse(await readFile(
  new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"
));
const regions = registry.countries.flatMap(country =>
  country.subregions.map(region => ({ ...region, countryCode: country.countryCode }))
);
const runAt = new Date().toISOString();
const DAY_MS = 86400000;
const EXPECTED_REGIONS = 80;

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
function monthBounds(month) {
  const [year, number] = month.split("-").map(Number);
  return {
    start: month + "-01",
    end: new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10)
  };
}
function coversDate(period, date) {
  return period.validFrom <= date && date <= period.validTo;
}
function metadataValue(row, field) {
  return row?.sourceEvidence?.[field] ?? null;
}
function summarizeRegion(result) {
  const referenceDateLocal = localDateAt(result.region.timezone, new Date(runAt));
  const weeklyAll = Array.isArray(result.weeklySignals) ? result.weeklySignals : [];
  const monthlyAll = Array.isArray(result.monthlySignals) ? result.monthlySignals : [];
  const weeklyTarget = weeklyAll.filter(row =>
    row.validTo >= leadDate(referenceDateLocal, 17) &&
    row.validFrom <= leadDate(referenceDateLocal, 45)
  ).sort((a, b) => a.validFrom.localeCompare(b.validFrom));
  const weeklyBoundary = weeklyTarget.filter(row => row.validTo > leadDate(referenceDateLocal, 46));
  const weeklyUsable = weeklyTarget.filter(row => row.validTo <= leadDate(referenceDateLocal, 46));
  const weeklyDays = Array.from({ length: 25 }, (_, i) => i + 17);
  const weeklyCovered = weeklyDays.filter(lead =>
    weeklyUsable.some(row => coversDate(row, leadDate(referenceDateLocal, lead)))
  );
  const monthlyTarget = monthlyAll.filter(row => {
    const bounds = monthBounds(row.month);
    return bounds.end >= leadDate(referenceDateLocal, 46) &&
      bounds.start <= leadDate(referenceDateLocal, 90);
  }).sort((a, b) => a.month.localeCompare(b.month));
  const monthlyDays = Array.from({ length: 45 }, (_, i) => i + 46);
  const monthlyCovered = monthlyDays.filter(lead => {
    const date = leadDate(referenceDateLocal, lead);
    return monthlyTarget.some(row => row.month === date.slice(0, 7));
  });
  const fieldCoverage = (rows, fields) => Object.fromEntries(fields.map(field => [
    field, {
      valid: rows.filter(row => typeof row[field] === "number" && Number.isFinite(row[field])).length,
      missingPeriods: rows.filter(row => typeof row[field] !== "number" || !Number.isFinite(row[field]))
        .map(row => row.validFrom ?? row.month)
    }
  ]));
  const weeklyFields = fieldCoverage(weeklyUsable, [
    "temperatureAnomalyC", "precipitationAnomaly", "precipitationEfi"
  ]);
  const monthlyFields = fieldCoverage(monthlyTarget, [
    "temperatureAnomalyC", "precipitationAnomaly"
  ]);
  const weeklySource = result.sourceEvidence?.weekly ?? {};
  const monthlySource = result.sourceEvidence?.monthly ?? {};
  const missing = [];
  if (weeklyCovered.length < weeklyDays.length) missing.push("ec46-weekly-days");
  if (monthlyCovered.length < monthlyDays.length) missing.push("seas5-monthly-days");
  for (const [field, item] of Object.entries(weeklyFields)) {
    if (!item.valid) missing.push("ec46-no-" + field);
    else if (item.missingPeriods.length) missing.push("ec46-partial-" + field);
  }
  for (const [field, item] of Object.entries(monthlyFields)) {
    if (!item.valid) missing.push("seas5-no-" + field);
    else if (item.missingPeriods.length) missing.push("seas5-partial-" + field);
  }
  const provenance = {
    weeklyRequestedModel: weeklySource.requestedModel ?? result.modelId?.weekly ?? null,
    weeklyResponseModel: weeklySource.responseModel ?? null,
    weeklyFetchedAt: weeklySource.fetchedAt ?? result.fetchedAt ?? null,
    weeklyIssuedAt: weeklySource.issuedAt ?? null,
    monthlyRequestedModel: monthlySource.requestedModel ?? result.modelId?.monthly ?? null,
    monthlyResponseModel: monthlySource.responseModel ?? null,
    monthlyFetchedAt: monthlySource.fetchedAt ?? result.fetchedAt ?? null,
    monthlyIssuedAt: monthlySource.issuedAt ?? null
  };
  const provenanceFlags = [];
  if (provenance.weeklyRequestedModel !== "ecmwf_ec46") provenanceFlags.push("ec46-requested-model-mismatch");
  if (provenance.monthlyRequestedModel !== "ecmwf_seas5") provenanceFlags.push("seas5-requested-model-mismatch");
  if (!provenance.weeklyFetchedAt) provenanceFlags.push("ec46-fetch-time-missing");
  if (!provenance.monthlyFetchedAt) provenanceFlags.push("seas5-fetch-time-missing");
  if (!provenance.weeklyResponseModel) provenanceFlags.push("ec46-response-model-not-reported");
  if (!provenance.monthlyResponseModel) provenanceFlags.push("seas5-response-model-not-reported");
  if (!provenance.weeklyIssuedAt) provenanceFlags.push("ec46-issued-at-not-reported");
  if (!provenance.monthlyIssuedAt) provenanceFlags.push("seas5-issued-at-not-reported");
  return {
    id: result.region.id,
    countryCode: result.region.countryCode,
    timezone: result.region.timezone,
    referenceDateLocal,
    status: result.status,
    sourceFailureReason: result.quality?.reason ?? null,
    weekly: {
      model: "ECMWF EC46",
      validPeriods: weeklyUsable.length,
      periodRanges: weeklyUsable.map(row => [row.validFrom, row.validTo]),
      coveredLeadDays: weeklyCovered.length,
      expectedCoveredLeadDays: weeklyDays.length,
      coveragePct: Number((weeklyCovered.length / weeklyDays.length * 100).toFixed(2)),
      missingLeadDays: weeklyDays.filter(day => !weeklyCovered.includes(day)),
      expectedBoundaryGapD42D45: [42, 43, 44, 45],
      boundaryPeriodsExcluded: weeklyBoundary.length,
      boundaryPeriods: weeklyBoundary.map(row => [row.validFrom, row.validTo]),
      fields: weeklyFields
    },
    monthly: {
      model: "ECMWF SEAS5",
      returnedPeriods: monthlyTarget.map(row => row.month),
      coveredLeadDays: monthlyCovered.length,
      expectedLeadDays: monthlyDays.length,
      coveragePct: Number((monthlyCovered.length / monthlyDays.length * 100).toFixed(2)),
      missingLeadDays: monthlyDays.filter(day => !monthlyCovered.includes(day)),
      fields: monthlyFields
    },
    provenance,
    provenanceFlags,
    availabilityFlags: missing
  };
}
async function fetchModelMetadata(model) {
  const url = "https://api.open-meteo.com/data/" + model + "/static/meta.json";
  let lastFailure = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        lastFailure = { httpStatus: response.status };
        if (response.status !== 429 && response.status < 500) break;
      } else {
        const payload = await response.json();
        const iso = value => Number.isFinite(value) ? new Date(value * 1000).toISOString() : null;
        return {
          model, status: "available", attempts: attempt, fetchedAt: new Date().toISOString(),
          lastRunInitialisationTime: iso(payload.last_run_initialisation_time),
          lastRunModificationTime: iso(payload.last_run_modification_time),
          lastRunAvailabilityTime: iso(payload.last_run_availability_time),
          updateIntervalSeconds: payload.update_interval_seconds ?? null,
          temporalResolutionSeconds: payload.temporal_resolution_seconds ?? null
        };
      }
    } catch (error) {
      lastFailure = { error: error instanceof Error ? error.message : String(error) };
    }
    if (attempt < 3) await new Promise(resolve => setTimeout(resolve, attempt * 1500));
  }
  return {
    model, status: "unavailable", attempts: 3, fetchedAt: new Date().toISOString(),
    ...(lastFailure ?? {})
  };
}
function summarize(rows) {
  const count = predicate => rows.filter(predicate).length;
  return {
    regions: rows.length,
    complete: count(row => row.status === "complete"),
    partial: count(row => row.status === "partial"),
    unavailable: count(row => row.status === "unavailable"),
    weeklyCoverage100: count(row => row.weekly.coveragePct === 100),
    monthlyCoverage100: count(row => row.monthly.coveragePct === 100),
    regionsWithAvailabilityFlags: count(row => row.availabilityFlags.length > 0),
    regionsWithProvenanceFlags: count(row => row.provenanceFlags.length > 0)
  };
}

const report = {
  schemaVersion: 1,
  auditId: "B2.13.10-80-REGION-LIVE-DATA-AVAILABILITY",
  runAt,
  requestedRegions: regions.length,
  requestedProviderCalls: regions.length * 2,
  status: "running",
  methodology: {
    weeklyHorizon: "D17-D41 usable complete EC46 weekly periods",
    weeklyBoundary: "D42-D45 are a known EC46 weekly boundary gap; they are explicitly listed and excluded from the usable coverage denominator",
    monthlyHorizon: "D46-D90 SEAS5 monthly anomaly periods, day coverage counted by local calendar month",
    requiredFields: {
      weekly: ["temperatureAnomalyC", "precipitationAnomaly", "precipitationEfi"],
      monthly: ["temperatureAnomalyC", "precipitationAnomaly"]
    },
    provenance: "Records requested model, response model, per-request fetch time, issue time, and independent model metadata where supplied. Missing provider response/issue timestamps are flagged, not fabricated.",
    retries: "Incomplete regions are retried at most twice with reduced concurrency; no unbounded waiting.",
    exclusions: ["ERA5-Land", "SEAS5 hindcast", "station sources"],
    nonActions: ["no anomaly correction", "no interpolation", "no imputation", "no production UI change", "no production deployment"]
  }
};
try {
  if (regions.length !== EXPECTED_REGIONS) throw new Error("Expected exactly 80 regions; found " + regions.length);
  const [ec46Metadata, seas5Metadata] = await Promise.all([
    fetchModelMetadata("ecmwf_ec46"), fetchModelMetadata("ecmwf_seas5")
  ]);
  let batch = await fetchRegionalSeasonalBatch(regions, { concurrency: 2 });
  let results = [...batch.results];
  const retryLog = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    const pending = regions.filter((region, index) => results[index].status !== "complete");
    if (!pending.length) break;
    await new Promise(resolve => setTimeout(resolve, attempt * 1500));
    const retry = await fetchRegionalSeasonalBatch(pending, {
      concurrency: attempt === 1 ? 2 : 1
    });
    retry.results.forEach(next => {
      const index = results.findIndex(current => current.region.id === next.region.id);
      const rank = value => value === "complete" ? 2 : value === "partial" ? 1 : 0;
      if (index >= 0 && rank(next.status) >= rank(results[index].status)) results[index] = next;
      retryLog.push({ attempt, regionId: next.region.id, status: next.status, reason: next.quality?.reason ?? null });
    });
  }
  const rows = results.map(summarizeRegion);
  report.statusCounts = results.reduce((acc, row) => {
    acc[row.status] = (acc[row.status] ?? 0) + 1;
    return acc;
  }, {});
  report.byCountry = Object.fromEntries(registry.countries.map(country => [
    country.countryCode, summarize(rows.filter(row => row.countryCode === country.countryCode))
  ]));
  report.summary = summarize(rows);
  report.regions = rows;
  report.retryLog = retryLog;
  report.modelMetadata = { ec46: ec46Metadata, seas5: seas5Metadata };
  report.availabilityFlags = rows.flatMap(row =>
    row.availabilityFlags.map(flag => ({ regionId: row.id, flag }))
  );
  report.provenanceFlags = rows.flatMap(row =>
    row.provenanceFlags.map(flag => ({ regionId: row.id, flag }))
  );
  report.qualityStatus = report.summary.unavailable > 0 ||
    report.summary.weeklyCoverage100 < EXPECTED_REGIONS ||
    report.summary.monthlyCoverage100 < EXPECTED_REGIONS ||
    report.availabilityFlags.length > 0 ||
    report.provenanceFlags.length > 0
      ? "review-required" : "pass";
  report.status = results.every(row => row.status === "complete") ? "complete" : "partial";
} catch (error) {
  report.status = "failed";
  report.error = error instanceof Error ? error.message : String(error);
}
report.activation = { productionEnabled: false, rankingEnabled: false, uiConnected: false };
await mkdir(new URL("../artifacts/b2-13/", import.meta.url), { recursive: true });
await writeFile(
  new URL("../artifacts/b2-13/80-region-live-data-availability.json", import.meta.url),
  JSON.stringify(report, null, 2) + "\n"
);
console.log(JSON.stringify({
  auditId: report.auditId,
  status: report.status,
  qualityStatus: report.qualityStatus ?? null,
  statusCounts: report.statusCounts ?? null,
  summary: report.summary ?? null,
  availabilityFlags: report.availabilityFlags?.length ?? null,
  provenanceFlags: report.provenanceFlags?.length ?? null,
  modelMetadata: report.modelMetadata ?? null,
  output: "artifacts/b2-13/80-region-live-data-availability.json"
}, null, 2));
if (report.status === "failed") process.exitCode = 1;
