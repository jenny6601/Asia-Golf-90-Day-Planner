import { readFile, mkdir, writeFile } from "node:fs/promises";
import { fetchRegionalSeasonalBundle } from "../assets/js/regional-seasonal-provider.js";

const registry = JSON.parse(await readFile(new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"));
const regions = registry.countries.flatMap(country => country.subregions.map(region => ({ ...region, countryCode: country.countryCode })));
const startedAt = new Date().toISOString();
const report = {
  auditId: "B2.13.27-REAL-80-REGION-SEASONAL-REQUEST-CONTRACT",
  startedAt,
  evidenceType: "live Open-Meteo Seasonal Forecast API requests; read-only; no production activation",
  expectedRegions: 80,
  expectedLanes: 160,
  excluded: ["ERA5-Land", "SEAS5 hindcast", "station sources"],
  activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
};

try {
  if (regions.length !== 80) throw new Error("Expected exactly 80 registered regions; found " + regions.length);
  const bundle = await fetchRegionalSeasonalBundle(regions, {
    concurrency: 4,
    auditNow: startedAt
  });
  const lanes = bundle.results.flatMap(region => [
    { regionId: region.region.id, countryCode: region.region.countryCode, model: "ecmwf_ec46", evidence: region.sourceEvidence?.weekly },
    { regionId: region.region.id, countryCode: region.region.countryCode, model: "ecmwf_seas5", evidence: region.sourceEvidence?.monthly }
  ]);
  const count = predicate => lanes.filter(predicate).length;
  report.completedAt = new Date().toISOString();
  report.bundleStatus = bundle.status;
  report.regionalRequestsStarted = bundle.regionalRequestsStarted;
  report.preflight = bundle.preflight;
  report.modelMetadata = bundle.metadata ? {
    ec46: bundle.metadata.ec46,
    seas5: bundle.metadata.seas5
  } : null;
  report.summary = {
    requestedRegions: bundle.requestedRegions,
    observedRegions: bundle.results.length,
    expectedLanes: 160,
    observedLanes: lanes.length,
    successfulRegionalRequests: count(row => row.evidence?.requestStatus === "success"),
    failedOrMissingRegionalRequests: count(row => row.evidence?.requestStatus !== "success"),
    contractVerifiedLanes: count(row => row.evidence?.contractAudit?.contractStatus === "request-and-model-cycle-verified"),
    heldLanes: count(row => row.evidence?.contractAudit?.contractStatus !== "request-and-model-cycle-verified"),
    responseModelEchoReported: count(row => typeof row.evidence?.responseModel === "string"),
    providerIssuedAtReported: count(row => typeof row.evidence?.issuedAt === "string")
  };
  report.byModel = Object.fromEntries(["ecmwf_ec46", "ecmwf_seas5"].map(model => {
    const selected = lanes.filter(row => row.model === model);
    return [model, {
      expected: 80,
      observed: selected.length,
      contractVerified: selected.filter(row => row.evidence?.contractAudit?.contractStatus === "request-and-model-cycle-verified").length,
      held: selected.filter(row => row.evidence?.contractAudit?.contractStatus !== "request-and-model-cycle-verified").length,
      flags: selected.flatMap(row => (row.evidence?.contractAudit?.flags ?? ["regional-request-not-successful"]).map(flag => ({ regionId: row.regionId, flag })))
    }];
  }));
  report.status = report.summary.contractVerifiedLanes === 160 ? "all-160-contracts-verified" :
    bundle.regionalRequestsStarted ? "partial-live-evidence" : "metadata-preflight-blocked";
  report.interpretation = {
    modelIdentity: "Verified by the exact models query parameter used for each regional HTTP request, paired with the matching global model metadata snapshot.",
    responseModelEcho: "Optional only; not required by the published Seasonal API response schema.",
    issuedAt: "Not supplied by the documented API response schema; left null and not substituted with a different timestamp.",
    publication: "This live contract audit does not change the existing publication gate. Publication remains disabled."
  };
  report.regions = bundle.results.map(region => ({
    regionId: region.region.id,
    countryCode: region.region.countryCode,
    status: region.status,
    weeklyContract: region.sourceEvidence?.weekly?.contractAudit ?? null,
    monthlyContract: region.sourceEvidence?.monthly?.contractAudit ?? null
  }));
} catch (error) {
  report.completedAt = new Date().toISOString();
  report.status = "audit-execution-failed";
  report.error = error instanceof Error ? error.message : String(error);
}
await mkdir(new URL("../artifacts/b2-13/", import.meta.url), { recursive: true });
await writeFile(new URL("../artifacts/b2-13/real-80-region-seasonal-request-contract-b2-13-27.json", import.meta.url), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({
  auditId: report.auditId,
  status: report.status,
  summary: report.summary ?? null,
  output: "artifacts/b2-13/real-80-region-seasonal-request-contract-b2-13-27.json"
}, null, 2));
if (report.status === "audit-execution-failed") process.exitCode = 1;
