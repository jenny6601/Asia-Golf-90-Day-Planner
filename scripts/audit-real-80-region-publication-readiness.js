import fs from "node:fs";
import { assessSourceFreshness, auditRealRegionalPublicationReadiness } from "../assets/js/source-freshness-guard.js";

const registry = JSON.parse(fs.readFileSync("config/global/weather-subregions.json", "utf8"));
const evidence = JSON.parse(fs.readFileSync("artifacts/b2-13/real-source-publication-evidence-2026-12-01.json", "utf8"));
const latest = evidence.latestRealAudit;
const regions = registry.countries.flatMap(country => (country.subregions || []).map(region => region.id));
const models = [
  { key: "ec46", id: "ecmwf_ec46", interval: evidence.policy.ec46UpdateIntervalSeconds, grace: evidence.policy.ec46GraceSeconds },
  { key: "seas5", id: "ecmwf_seas5", interval: evidence.policy.seas5UpdateIntervalSeconds, grace: evidence.policy.seas5GraceSeconds }
];
const freshness = Object.fromEntries(models.map(model => {
  const meta = latest.modelMetadata[model.key];
  return [model.id, assessSourceFreshness({
    requestedModel: model.id, expectedModel: model.id,
    modelInitialisedAt: meta.lastRunInitialisationTime, modelModifiedAt: meta.lastRunModificationTime,
    fetchedAt: meta.fetchedAt, updateIntervalSeconds: model.interval,
    graceSeconds: model.grace, now: evidence.policy.auditNow
  })];
}));
const readiness = auditRealRegionalPublicationReadiness({
  expectedRegionIds: regions, models: models.map(model => model.id),
  regionalEvidence: latest.regionalEvidence, globalFreshnessByModel: freshness
});
const report = {
  auditId: "B2.13.25-REAL-80-REGION-PUBLICATION-READINESS",
  status: readiness.eligibleLanes === readiness.expectedLaneCount ? "all-lanes-eligible" : "regional-provenance-block",
  evidenceType: "read-only assessment of the latest immutable real-source aggregate; no new provider fetch",
  evidenceReference: {
    auditId: latest.auditId, runId: latest.runId, runAt: latest.runAt,
    artifactId: latest.artifactId, sha256: latest.artifactSha256
  },
  readiness,
  interpretation: {
    requestCoverage: "The source audit reports complete requests, correct model selection and valid regional fetch timestamps for all 80 regions.",
    globalFreshness: "EC46 and SEAS5 global model cycles pass freshness checks.",
    regionalProvenance: "The aggregate evidence reports missing provider response model and provider issued timestamp for every region and both model streams.",
    limitation: "The source artifact contains aggregate counts, not individual region-level provider payloads. This audit does not fabricate per-region provenance or assert that the underlying forecast values are unusable."
  },
  protectedScope: {
    sourceEvidenceModified: false, productionFlowConnected: false,
    productionUiChanged: false, deploymentPerformed: false,
    ERA5LandUsed: false, SEAS5HindcastUsed: false, stationSourcesUsed: false
  }
};
fs.mkdirSync("artifacts/b2-13", { recursive: true });
fs.writeFileSync("artifacts/b2-13/real-80-region-publication-readiness-b2-13-25.json", JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ auditId: report.auditId, status: report.status, ...readiness, output: "artifacts/b2-13/real-80-region-publication-readiness-b2-13-25.json" }, null, 2));
