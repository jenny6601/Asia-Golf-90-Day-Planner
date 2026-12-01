import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fetchRegionalSeasonalBatch } from "../assets/js/regional-seasonal-provider.js";

const registry = JSON.parse(await readFile(new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"));
const regions = registry.countries.flatMap(country => country.subregions.map(region => ({ ...region, countryCode: country.countryCode })));
const startedAt = new Date().toISOString();
const EXPECTED = 80;
const DAY = 86400;
const iso = value => Number.isFinite(value) ? new Date(value * 1000).toISOString() : null;
const validTime = value => typeof value === "string" && Number.isFinite(Date.parse(value));
const ageHours = (time, now) => validTime(time) ? (Date.parse(now) - Date.parse(time)) / 3600000 : null;

async function modelMetadata(model) {
  const url = "https://api.open-meteo.com/data/" + model + "/static/meta.json";
  let failure = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        failure = { httpStatus: response.status };
        if (response.status !== 429 && response.status < 500) break;
      } else {
        const body = await response.json();
        return {
          model, status: "available", fetchedAt: new Date().toISOString(), attempts: attempt,
          lastRunInitialisationTime: iso(body.last_run_initialisation_time),
          lastRunModificationTime: iso(body.last_run_modification_time),
          lastRunAvailabilityTime: iso(body.last_run_availability_time),
          updateIntervalSeconds: body.update_interval_seconds ?? null,
          temporalResolutionSeconds: body.temporal_resolution_seconds ?? null
        };
      }
    } catch (error) {
      failure = { error: error instanceof Error ? error.message : String(error) };
    }
    if (attempt < 3) await new Promise(resolve => setTimeout(resolve, attempt * 1500));
  }
  return { model, status: "unavailable", fetchedAt: new Date().toISOString(), ...(failure ?? {}) };
}

const report = {
  schemaVersion: 1,
  auditId: "B2.13.11-80-REGION-SOURCE-PROVENANCE",
  startedAt,
  requestedRegions: regions.length,
  methodology: {
    expectedModels: { weekly: "ecmwf_ec46", monthly: "ecmwf_seas5" },
    timestampSemantics: "Regional fetchedAt is the request retrieval time; model initialisation/modification/availability timestamps are independent provider metadata and are not interchangeable.",
    freshnessPolicy: "Compare metadata age with provider update interval plus a documented grace window (EC46 12h; SEAS5 7d). This is a data-cycle check, not a claim of forecast skill.",
    provenanceLimitation: "Missing per-region responseModel or issuedAt remains explicitly missing; global metadata does not fabricate per-region provenance.",
    excluded: ["ERA5-Land", "SEAS5 hindcast", "station sources"],
    nonActions: ["no anomaly correction", "no interpolation", "no data activation", "no UI change", "no production deployment"]
  },
  activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
};

try {
  if (regions.length !== EXPECTED) throw new Error("Expected exactly 80 regions; found " + regions.length);
  const [ec46, seas5] = await Promise.all([modelMetadata("ecmwf_ec46"), modelMetadata("ecmwf_seas5")]);
  const batch = await fetchRegionalSeasonalBatch(regions, { concurrency: 2 });
  const completedAt = new Date().toISOString();
  const rows = batch.results.map(result => {
    const weekly = result.sourceEvidence?.weekly ?? {};
    const monthly = result.sourceEvidence?.monthly ?? {};
    const flags = [];
    if (result.modelId?.weekly !== "ecmwf_ec46") flags.push("ec46-requested-model-mismatch");
    if (result.modelId?.monthly !== "ecmwf_seas5") flags.push("seas5-requested-model-mismatch");
    if (!validTime(result.fetchedAt)) flags.push("regional-fetch-time-missing-or-invalid");
    if (!validTime(weekly.fetchedAt)) flags.push("ec46-source-fetch-time-missing");
    if (!validTime(monthly.fetchedAt)) flags.push("seas5-source-fetch-time-missing");
    if (!weekly.responseModel) flags.push("ec46-response-model-not-reported");
    if (!monthly.responseModel) flags.push("seas5-response-model-not-reported");
    if (!weekly.issuedAt) flags.push("ec46-issued-at-not-reported");
    if (!monthly.issuedAt) flags.push("seas5-issued-at-not-reported");
    return {
      id: result.region.id, countryCode: result.region.countryCode, status: result.status,
      requestedModels: result.modelId ?? null,
      regionalFetchedAt: result.fetchedAt ?? null,
      ec46: { sourceFetchedAt: weekly.fetchedAt ?? null, responseModel: weekly.responseModel ?? null, issuedAt: weekly.issuedAt ?? null },
      seas5: { sourceFetchedAt: monthly.fetchedAt ?? null, responseModel: monthly.responseModel ?? null, issuedAt: monthly.issuedAt ?? null },
      flags
    };
  });
  const summarize = rows => ({
    regions: rows.length,
    complete: rows.filter(r => r.status === "complete").length,
    requestedModelMatch: rows.filter(r => r.requestedModels?.weekly === "ecmwf_ec46" && r.requestedModels?.monthly === "ecmwf_seas5").length,
    regionalFetchTimeValid: rows.filter(r => validTime(r.regionalFetchedAt)).length,
    withMissingProviderProvenance: rows.filter(r => r.flags.some(f => f.includes("not-reported") || f.includes("source-fetch-time"))).length
  });
  const now = completedAt;
  const freshness = (meta, graceHours) => {
    const anchor = meta.lastRunModificationTime ?? meta.lastRunAvailabilityTime ?? meta.lastRunInitialisationTime;
    const age = ageHours(anchor, now);
    const interval = meta.updateIntervalSeconds;
    return {
      anchorTimestamp: anchor,
      anchorMeaning: meta.lastRunModificationTime ? "lastRunModificationTime" : meta.lastRunAvailabilityTime ? "lastRunAvailabilityTime" : "lastRunInitialisationTime",
      ageHours: age === null ? null : Number(age.toFixed(2)),
      updateIntervalHours: Number.isFinite(interval) ? Number((interval / 3600).toFixed(2)) : null,
      graceHours,
      status: meta.status !== "available" || age === null || !Number.isFinite(interval) ? "review-required" :
        age <= interval / 3600 + graceHours ? "within-update-window" : "overdue"
    };
  };
  report.completedAt = completedAt;
  report.byCountry = Object.fromEntries(registry.countries.map(country => {
    const selected = rows.filter(row => row.countryCode === country.countryCode);
    return [country.countryCode, summarize(selected)];
  }));
  report.summary = summarize(rows);
  report.regions = rows;
  report.modelMetadata = {
    ec46: { ...ec46, freshness: freshness(ec46, 12) },
    seas5: { ...seas5, freshness: freshness(seas5, 168) }
  };
  report.cycleInterpretation = {
    ec46: ec46.lastRunInitialisationTime ? "Operational EC46 cycle " + ec46.lastRunInitialisationTime + "; daily update interval checked against modification time." : "EC46 cycle could not be established.",
    seas5: seas5.lastRunInitialisationTime ? "Latest published operational SEAS5 cycle " + seas5.lastRunInitialisationTime + "; this label reflects provider metadata only and does not assume a December cycle before publication." : "SEAS5 cycle could not be established."
  };
  report.provenanceFlagCount = rows.reduce((sum, row) => sum + row.flags.length, 0);
  report.provenanceFlags = rows.flatMap(row => row.flags.map(flag => ({ regionId: row.id, flag })));
  report.status = rows.length === EXPECTED && rows.every(row => row.status === "complete") ? "complete" : "partial";
  const freshnessStatuses = [ec46, seas5].map((meta, i) => freshness(meta, i === 0 ? 12 : 168).status);
  report.qualityStatus = report.status !== "complete" || freshnessStatuses.some(s => s !== "within-update-window") ||
    report.provenanceFlagCount > 0 ? "review-required" : "pass";
} catch (error) {
  report.status = "failed";
  report.qualityStatus = "review-required";
  report.error = error instanceof Error ? error.message : String(error);
}
await mkdir(new URL("../artifacts/b2-13/", import.meta.url), { recursive: true });
await writeFile(new URL("../artifacts/b2-13/80-region-source-provenance.json", import.meta.url), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({
  auditId: report.auditId, status: report.status, qualityStatus: report.qualityStatus,
  summary: report.summary ?? null, provenanceFlagCount: report.provenanceFlagCount ?? null,
  modelMetadata: report.modelMetadata ?? null, cycleInterpretation: report.cycleInterpretation ?? null,
  output: "artifacts/b2-13/80-region-source-provenance.json"
}, null, 2));
if (report.status === "failed") process.exitCode = 1;
