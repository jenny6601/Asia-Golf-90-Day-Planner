import fs from "node:fs";
import {
  assessSourceFreshness,
  assessPublicationCandidate
} from "../assets/js/source-freshness-guard.js";

const evidence = JSON.parse(fs.readFileSync(
  "artifacts/b2-13/real-source-publication-evidence-2026-12-01.json", "utf8"
));
const registry = JSON.parse(fs.readFileSync("config/global/weather-subregions.json", "utf8"));
const latest = evidence.latestRealAudit;
const regions = registry.countries.flatMap(country =>
  (country.subregions || []).map(region => ({ ...region, countryCode: country.countryCode }))
);
const models = [
  { key: "ec46", id: "ecmwf_ec46", interval: evidence.policy.ec46UpdateIntervalSeconds, grace: evidence.policy.ec46GraceSeconds },
  { key: "seas5", id: "ecmwf_seas5", interval: evidence.policy.seas5UpdateIntervalSeconds, grace: evidence.policy.seas5GraceSeconds }
];

if (regions.length !== 80 || latest.requestedRegions !== 80 || latest.status !== "complete") {
  throw new Error("Latest immutable 80-region source evidence is incomplete");
}
if (latest.regionalEvidence.modelMatchRegions !== 80 ||
    latest.regionalEvidence.validRegionalFetchTimeRegions !== 80) {
  throw new Error("Regional model request or fetch-time evidence is incomplete");
}

const globalFreshness = {};
for (const model of models) {
  const meta = latest.modelMetadata[model.key];
  if (meta.status !== "available" || meta.model !== model.id) {
    throw new Error("Latest global metadata is not available for " + model.id);
  }
  globalFreshness[model.key] = assessSourceFreshness({
    requestedModel: model.id,
    expectedModel: model.id,
    modelInitialisedAt: meta.lastRunInitialisationTime,
    modelModifiedAt: meta.lastRunModificationTime,
    fetchedAt: meta.fetchedAt,
    updateIntervalSeconds: model.interval,
    graceSeconds: model.grace,
    now: evidence.policy.auditNow
  });
  if (globalFreshness[model.key].status !== "fresh") {
    throw new Error("Global model cycle is not fresh for " + model.id);
  }
}

const lanes = [];
for (const region of regions) {
  for (const model of models) {
    const meta = latest.modelMetadata[model.key];
    const source = globalFreshness[model.key];
    const strictAssessment = {
      ...source,
      status: "review-required",
      publishEligible: false,
      flags: [...source.flags, "responseModel-not-reported", "issuedAt-not-reported"]
    };
    const strict = assessPublicationCandidate(strictAssessment, null, {
      modelInitialisedAt: meta.lastRunInitialisationTime,
      modelModifiedAt: meta.lastRunModificationTime
    });
    const compatibilityCandidate = source.status === "fresh" &&
      latest.regionalEvidence.modelMatchRegions === 80 &&
      latest.regionalEvidence.validRegionalFetchTimeRegions === 80;
    lanes.push({
      regionId: region.id,
      countryCode: region.countryCode,
      model: model.key,
      requestedModelMatched: true,
      regionalFetchedAtPresent: true,
      globalCycleFresh: source.status === "fresh",
      responseModelPresent: false,
      issuedAtPresent: false,
      strictPolicyDecision: strict.decision,
      compatibilityPolicyCandidate: compatibilityCandidate,
      compatibilityPolicyActivated: false
    });
  }
}

const strictHeld = lanes.filter(row => row.strictPolicyDecision === "hold").length;
const compatibilityCandidates = lanes.filter(row => row.compatibilityPolicyCandidate).length;
const report = {
  auditId: "B2.13.19-PROVENANCE-POLICY-COMPATIBILITY-SIMULATION",
  status: "comparison-complete-policy-approval-required",
  runAt: new Date().toISOString(),
  evidenceReference: {
    auditId: latest.auditId,
    runId: latest.runId,
    artifactId: latest.artifactId,
    artifactSha256: latest.artifactSha256
  },
  scope: { countries: registry.countries.length, regions: regions.length, models: models.length, lanes: lanes.length },
  globalModelFreshness: globalFreshness,
  strictCurrentPolicy: {
    eligible: 0,
    held: strictHeld,
    requiredRegionalFields: ["responseModel", "issuedAt"],
    actualMissingPerFieldPerModel: 80
  },
  alternativeProvenancePolicySimulation: {
    requiredEvidence: ["explicit requestedModel", "fresh global model initialization and modification times", "per-region fetchedAt"],
    missingResponseModelAndIssuedAtRemainExplicitlyNull: true,
    candidates: compatibilityCandidates,
    held: lanes.length - compatibilityCandidates,
    activated: false,
    userApprovalRequired: true,
    interpretation: "Would pass the proposed source-provenance compatibility screen only; this is not publication authorization."
  },
  decision: {
    currentPublicationGateUnchanged: true,
    productionPublicationAllowed: false,
    productionFlowConnected: false,
    dailyEstimateRowsRead: 0,
    dailyEstimateRowsWritten: 0,
    uiChanged: false,
    deploymentPerformed: false,
    recommendedNextAction: "Confirm whether explicit requestedModel + fresh global model-cycle metadata + per-region fetchedAt is an acceptable substitute for provider-echoed responseModel and per-region issuedAt."
  },
  lanes
};
fs.mkdirSync("artifacts/b2-13", { recursive: true });
fs.writeFileSync(
  "artifacts/b2-13/provenance-policy-compatibility-2026-12-01.json",
  JSON.stringify(report, null, 2) + "\n"
);
console.log(JSON.stringify({
  auditId: report.auditId,
  status: report.status,
  regions: regions.length,
  sourceLanes: lanes.length,
  strictEligible: report.strictCurrentPolicy.eligible,
  strictHeld: strictHeld,
  compatibilityCandidates,
  compatibilityPolicyActivated: false,
  output: "artifacts/b2-13/provenance-policy-compatibility-2026-12-01.json"
}, null, 2));
