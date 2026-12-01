import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fetchRegionalSeasonalBatch } from "../assets/js/regional-seasonal-provider.js";
import { fetchBothModelMetadata } from "../assets/js/open-meteo-model-metadata.js";
import { bindRegionalModelProvenance } from "../assets/js/regional-provenance-binding.js";

const registry = JSON.parse(await readFile(
  new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"
));
const regions = registry.countries.flatMap(country =>
  country.subregions.map(region => ({ ...region, countryCode: country.countryCode }))
);
const runAt = new Date().toISOString();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const rank = status => status === "complete" ? 2 : status === "partial" ? 1 : 0;
const report = {
  schemaVersion: 1,
  auditId: "B2.13.18-REAL-REGIONAL-PROVENANCE-BINDING",
  runAt,
  requestedRegions: regions.length,
  status: "running",
  policy: {
    metadataFetchedBeforeRegionalRequests: true,
    regionalInitialConcurrency: 2,
    retryRounds: 2,
    retryConcurrency: [2, 1],
    retryDelaysMs: [2500, 5000],
    noStaleMetadataFallback: true,
    noFabricatedResponseModelOrIssuedAt: true,
    activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
  }
};

try {
  if (regions.length !== 80) throw new Error("Expected exactly 80 registered regions");
  const metadata = await fetchBothModelMetadata({
    maxAttempts: 3, delaysMs: [1000, 2000], timeoutMs: 30000
  });
  report.globalModelMetadata = metadata;
  const modelMap = {
    weekly: { id: "ecmwf_ec46", metadata: metadata.ec46 },
    monthly: { id: "ecmwf_seas5", metadata: metadata.seas5 }
  };
  // Fail closed before making 80 regional requests if either model's
  // latest global metadata cannot be obtained. Never fall back to an older snapshot.
  if (metadata.status !== "available") {
    report.status = "metadata-preflight-blocked";
    report.summary = {
      completeRegions: 0, partialRegions: 0, unavailableRegions: 0,
      sourceLanes: 0, boundLanes: 0, reviewRequiredLanes: 0,
      providerResponseModelEchoPresent: 0, providerIssuedAtPresent: 0,
      publicationEligible: 0
    };
    report.interpretation = {
      reason: "At least one latest global metadata endpoint is unavailable after three bounded attempts.",
      action: "Regional 80-region fetch was intentionally skipped to avoid collecting data that cannot be provenance-bound.",
      fallbackUsed: false,
      activation: "No publication, ranking, UI connection, 5,920-row read/write, or deployment."
    };
  } else {
  let batch = await fetchRegionalSeasonalBatch(regions, { concurrency: 2 });
  let results = [...batch.results];
  const retryLog = [];
  for (let round = 0; round < 2; round++) {
    const failed = regions.filter((region, index) => results[index].status !== "complete");
    if (!failed.length) break;
    await wait([2500, 5000][round]);
    const retried = await fetchRegionalSeasonalBatch(failed, { concurrency: [2, 1][round] });
    for (const row of retried.results) {
      const index = results.findIndex(existing => existing.region.id === row.region.id);
      if (index >= 0 && rank(row.status) > rank(results[index].status)) results[index] = row;
    }
    retryLog.push({
      round: round + 1,
      requestedRegions: failed.length,
      statusCounts: retried.counts
    });
  }
  const statusCounts = results.reduce((counts, row) => {
    counts[row.status] = (counts[row.status] ?? 0) + 1;
    return counts;
  }, {});
  const lanes = [];
  for (const row of results) {
    for (const stream of ["weekly", "monthly"]) {
      const model = modelMap[stream];
      const requestedModel = row.modelId?.[stream] ?? null;
      const evidence = bindRegionalModelProvenance({
        regionId: row.region.id,
        requestedModel,
        regionalFetchStatus: row.status === "complete" ? "success" : "failed",
        regionalFetchedAt: row.fetchedAt,
        metadata: model.metadata,
        auditNow: new Date().toISOString()
      });
      if (requestedModel !== model.id) {
        evidence.flags.push("regional-requested-model-mismatch");
        evidence.provenanceStatus = "review-required";
      }
      lanes.push({
        regionId: row.region.id,
        countryCode: row.region.countryCode,
        stream,
        regionalStatus: row.status,
        regionalModelId: requestedModel,
        regionalFetchedAt: row.fetchedAt ?? null,
        providerResponseModelEcho: row.sourceEvidence?.[stream]?.responseModel ?? null,
        providerIssuedAt: row.sourceEvidence?.[stream]?.issuedAt ?? null,
        provenance: evidence
      });
    }
  }
  const bound = lanes.filter(row =>
    row.provenance.provenanceStatus === "bound-to-request-and-global-model-cycle"
  ).length;
  const held = lanes.length - bound;
  report.statusCounts = statusCounts;
  report.retryLog = retryLog;
  report.regions = results.map(row => ({
    id: row.region.id,
    countryCode: row.region.countryCode,
    status: row.status,
    modelId: row.modelId ?? null,
    fetchedAt: row.fetchedAt ?? null,
    sourceEvidence: row.sourceEvidence ?? null,
    quality: row.quality ?? null
  }));
  report.summary = {
    completeRegions: statusCounts.complete ?? 0,
    partialRegions: statusCounts.partial ?? 0,
    unavailableRegions: statusCounts.unavailable ?? 0,
    sourceLanes: lanes.length,
    boundLanes: bound,
    reviewRequiredLanes: held,
    providerResponseModelEchoPresent: lanes.filter(row => row.providerResponseModelEcho).length,
    providerIssuedAtPresent: lanes.filter(row => row.providerIssuedAt).length,
    publicationEligible: 0
  };
  report.lanes = lanes;
  report.status = report.summary.completeRegions === 80 && held === 0
    ? "complete-provenance-bound-audit-only"
    : "complete-with-provenance-holds";
  report.interpretation = {
    bound: "Each lane uses its actual successful regional request, actual regional fetchedAt, exact requested model ID, and a global metadata snapshot fetched before regional requests.",
    limitation: "The provider responseModel echo and per-region issuedAt remain whatever the provider actually returned; missing values are not fabricated. This audit does not activate publication.",
    protectedScope: "No 5,920-row estimates read/write, no production flow, no UI changes, no deployment, no ERA5-Land, no SEAS5 hindcast, and no station sources."
  };
  }

} catch (error) {
  report.status = "failed";
  report.error = error instanceof Error ? error.message : String(error);
}
await mkdir(new URL("../artifacts/b2-13/", import.meta.url), { recursive: true });
await writeFile(
  new URL("../artifacts/b2-13/real-regional-provenance-binding-2026-12-01.json", import.meta.url),
  JSON.stringify(report, null, 2) + "\\n"
);
console.log(JSON.stringify({
  auditId: report.auditId,
  status: report.status,
  requestedRegions: report.requestedRegions,
  statusCounts: report.statusCounts ?? null,
  summary: report.summary ?? null,
  retryRounds: report.retryLog?.length ?? 0,
  output: "artifacts/b2-13/real-regional-provenance-binding-2026-12-01.json"
}, null, 2));
if (report.status === "failed") process.exitCode = 1;
