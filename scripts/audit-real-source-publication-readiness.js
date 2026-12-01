import fs from "node:fs";
import assert from "node:assert/strict";
import {
  assessSourceFreshness,
  assessPublicationCandidate
} from "../assets/js/source-freshness-guard.js";

const registry = JSON.parse(fs.readFileSync("config/global/weather-subregions.json", "utf8"));
const evidence = JSON.parse(fs.readFileSync("artifacts/b2-13/real-source-publication-evidence-2026-12-01.json", "utf8"));
const auditNow = evidence.policy.auditNow;
const latest = evidence.latestRealAudit;
const regions = registry.countries.flatMap(country =>
  (country.subregions || []).map(region => ({ ...region, countryCode: country.countryCode }))
);
const expectedCountryCounts = { JP: 37, KR: 6, CN: 7, VN: 6, TH: 7, MY: 8, SG: 1, ID: 8 };
const countryCounts = Object.fromEntries(registry.countries.map(country => [
  country.countryCode, (country.subregions || []).length
]));

assert.equal(regions.length, 80);
assert.deepEqual(countryCounts, expectedCountryCounts);
assert.equal(new Set(regions.map(region => region.id)).size, 80);
assert.equal(latest.requestedRegions, 80);
assert.equal(latest.status, "complete");
assert.equal(latest.statusCounts.complete, 80);
assert.equal(latest.regionalEvidence.modelMatchRegions, 80);
assert.equal(latest.regionalEvidence.validRegionalFetchTimeRegions, 80);
assert.equal(latest.regionalEvidence.completeRegions, 80);
assert.equal(latest.regionalEvidence.missingEc46ResponseModel, 80);
assert.equal(latest.regionalEvidence.missingEc46IssuedAt, 80);
assert.equal(latest.regionalEvidence.missingSeas5ResponseModel, 80);
assert.equal(latest.regionalEvidence.missingSeas5IssuedAt, 80);
assert.equal(evidence.priorCoverageAudit.summary.complete, 80);
assert.equal(evidence.priorCoverageAudit.summary.weeklyCoverage100, 80);
assert.equal(evidence.priorCoverageAudit.summary.monthlyCoverage100, 80);

const models = [
  { key: "ec46", id: "ecmwf_ec46", interval: evidence.policy.ec46UpdateIntervalSeconds, grace: evidence.policy.ec46GraceSeconds },
  { key: "seas5", id: "ecmwf_seas5", interval: evidence.policy.seas5UpdateIntervalSeconds, grace: evidence.policy.seas5GraceSeconds }
];
const freshnessResults = {};
const laneResults = [];
let timezoneValid = 0;
let held = 0;

for (const model of models) {
  const meta = latest.modelMetadata[model.key];
  assert.equal(meta.model, model.id);
  assert.equal(meta.status, "available");
  const assessment = assessSourceFreshness({
    requestedModel: model.id,
    expectedModel: model.id,
    modelInitialisedAt: latest.modelMetadata[model.key].lastRunInitialisationTime,
    modelModifiedAt: latest.modelMetadata[model.key].lastRunModificationTime,
    fetchedAt: meta.fetchedAt,
    updateIntervalSeconds: model.interval,
    graceSeconds: model.grace,
    now: auditNow
  });
  freshnessResults[model.key] = assessment;
  assert.equal(assessment.status, "fresh");
  assert.equal(assessment.publishEligible, true);
  assert.deepEqual(assessment.flags, []);
}

for (const region of regions) {
  const timezone = region.candidateCoordinates?.timezone;
  assert.ok(typeof timezone === "string" && timezone.length > 0, `missing timezone: ${region.id}`);
  new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(auditNow));
  timezoneValid += 1;

  for (const model of models) {
    const meta = latest.modelMetadata[model.key];
    const globalAssessment = freshnessResults[model.key];
    const regionalAssessment = {
      ...globalAssessment,
      status: "review-required",
      publishEligible: false,
      flags: [...globalAssessment.flags, "responseModel-not-reported", "issuedAt-not-reported"]
    };
    const decision = assessPublicationCandidate(regionalAssessment, null, {
    modelInitialisedAt: latest.modelMetadata[model.key].lastRunInitialisationTime,
      modelModifiedAt: latest.modelMetadata[model.key].lastRunModificationTime
    });
    assert.equal(decision.decision, "hold");
    assert.equal(decision.publishEligible, false);
    held += 1;
    laneResults.push({
      regionId: region.id,
      countryCode: region.countryCode,
      model: model.key,
      globalMetadataStatus: meta.status,
      globalFreshness: globalAssessment.status,
      regionalProvenance: "incomplete",
      missingFields: ["responseModel", "issuedAt"],
      publicationDecision: decision.decision
    });
  }
}
assert.equal(timezoneValid, 80);
assert.equal(laneResults.length, 160);
assert.equal(held, 160);

const report = {
  auditId: "B2.13.18-REAL-SOURCE-PUBLICATION-READINESS-REFRESH",
  status: "complete-with-regional-provenance-block",
  evidenceType: "latest immutable 80-region source artifact with refreshed global model metadata; no new provider fetch in this gate",
  auditNow,
  evidenceReference: {
    auditId: latest.auditId,
    runId: latest.runId,
    runAt: latest.runAt,
    artifactId: latest.artifactId,
    sha256: latest.artifactSha256
  },
  priorCoverageEvidence: {
    auditId: evidence.priorCoverageAudit.auditId,
    artifactId: evidence.priorCoverageAudit.artifactId,
    sha256: evidence.priorCoverageAudit.artifactSha256,
    completeRegions: evidence.priorCoverageAudit.summary.complete,
    weeklyCoverage100Regions: evidence.priorCoverageAudit.summary.weeklyCoverage100,
    monthlyCoverage100Regions: evidence.priorCoverageAudit.summary.monthlyCoverage100
  },
  scope: { countries: registry.countries.length, regions: regions.length, countryCounts },
  latestRealSource: {
    status: latest.status,
    completeRegions: latest.regionalEvidence.completeRegions,
    requestedModelMatchRegions: latest.regionalEvidence.modelMatchRegions,
    validRegionalFetchTimestampRegions: latest.regionalEvidence.validRegionalFetchTimeRegions,
    metadataEndpointUnavailable: 0,
    missingRegionalProviderMetadata: latest.regionalEvidence
  },
  globalModelFreshness: Object.fromEntries(models.map(model => [model.key, {
    metadataStatus: latest.modelMetadata[model.key].status,
    freshnessStatus: freshnessResults[model.key].status,
    flags: freshnessResults[model.key].flags,
    fetchedAt: latest.modelMetadata[model.key].fetchedAt,
    modelInitialisedAt: latest.modelMetadata[model.key].lastRunInitialisationTime,
      modelModifiedAt: latest.modelMetadata[model.key].lastRunModificationTime
  }])),
  publicationGate: {
    sourceLanes: laneResults.length,
    globallyFreshCycles: 2,
    eligible: 0,
    held: held,
    holdReason: "global model cycles are fresh, but all 80 regions still lack responseModel and issuedAt; no regional provenance is fabricated"
  },
  protectedScope: {
    dailyEstimateRowsRead: 0,
    dailyEstimateRowsWritten: 0,
    productionFlowConnected: false,
    productionUiChanged: false,
    deploymentPerformed: false,
    ERA5LandUsed: false,
    SEAS5HindcastUsed: false,
    stationSourcesUsed: false
  },
  laneEvidence: laneResults
};
fs.mkdirSync("artifacts/b2-13", { recursive: true });
fs.writeFileSync("artifacts/b2-13/real-source-publication-readiness.json", JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({
  auditId: report.auditId,
  status: report.status,
  regions: regions.length,
  sourceLanes: laneResults.length,
  metadataEndpointsUnavailable: 2,
  eligible: report.publicationGate.eligible,
  held: report.publicationGate.held,
  missingRegionalProviderMetadata: latest.regionalEvidence,
  output: "artifacts/b2-13/real-source-publication-readiness.json"
}, null, 2));
