import fs from "node:fs";
import assert from "node:assert/strict";
import {
  assessSourceFreshness,
  assessPublicationCandidate
} from "../assets/js/source-freshness-guard.js";

const registry = JSON.parse(fs.readFileSync("config/global/weather-subregions.json", "utf8"));
const evidence = JSON.parse(fs.readFileSync("artifacts/b2-13/real-source-publication-evidence-2026-12-01.json", "utf8"));
const auditNow = evidence.policy.auditNow;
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
assert.equal(evidence.availabilityAudit.summary.complete, 80);
assert.equal(evidence.availabilityAudit.summary.weeklyCoverage100, 80);
assert.equal(evidence.availabilityAudit.summary.monthlyCoverage100, 80);
assert.equal(evidence.availabilityAudit.summary.regionsWithAvailabilityFlags, 0);
assert.equal(evidence.provenanceAudit.summary.requestedModelMatch, 80);
assert.equal(evidence.provenanceAudit.summary.regionalFetchTimeValid, 80);
assert.equal(evidence.provenanceAudit.summary.withMissingProviderProvenance, 80);
assert.equal(evidence.provenanceAudit.provenanceFlagCount, 320);

for (const [key, expectedModel, graceSeconds] of [
  ["ec46", "ecmwf_ec46", evidence.policy.ec46GraceSeconds],
  ["seas5", "ecmwf_seas5", evidence.policy.seas5GraceSeconds]
]) {
  const availabilityMeta = evidence.availabilityAudit.modelMetadata[key];
  const provenanceMeta = evidence.provenanceAudit.modelMetadata[key];
  assert.equal(availabilityMeta.model, expectedModel);
  assert.equal(provenanceMeta.model, expectedModel);
  assert.equal(availabilityMeta.lastRunInitialisationTime, provenanceMeta.lastRunInitialisationTime);
  assert.equal(availabilityMeta.lastRunModificationTime, provenanceMeta.lastRunModificationTime);
  assert.equal(availabilityMeta.lastRunAvailabilityTime, provenanceMeta.lastRunAvailabilityTime);
  assert.equal(availabilityMeta.updateIntervalSeconds, provenanceMeta.updateIntervalSeconds);
}

const models = [
  { key: "ec46", model: "ecmwf_ec46", graceSeconds: evidence.policy.ec46GraceSeconds },
  { key: "seas5", model: "ecmwf_seas5", graceSeconds: evidence.policy.seas5GraceSeconds }
];
const freshnessResults = {};
const laneResults = [];
let timezoneValid = 0;
let regionalFetchEvidenceValid = 0;
let eligible = 0;
let held = 0;

for (const model of models) {
  const meta = evidence.provenanceAudit.modelMetadata[model.key];
  const assessment = assessSourceFreshness({
    requestedModel: model.model,
    expectedModel: model.model,
    modelInitialisedAt: meta.lastRunInitialisationTime,
    modelModifiedAt: meta.lastRunModificationTime,
    fetchedAt: meta.fetchedAt,
    updateIntervalSeconds: meta.updateIntervalSeconds,
    graceSeconds: model.graceSeconds,
    now: auditNow
  });
  freshnessResults[model.key] = assessment;
  assert.equal(assessment.status, "fresh", `${model.key} global source metadata must pass its freshness window`);
  assert.equal(assessment.publishEligible, true);
}

for (const region of regions) {
  const timezone = region.candidateCoordinates?.timezone;
  assert.ok(typeof timezone === "string" && timezone.length > 0, `missing timezone: ${region.id}`);
  new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(auditNow));
  timezoneValid += 1;

  // The source audit's 80/80 aggregate confirms a valid per-region fetch timestamp;
  // the individual timestamp is deliberately not reconstructed from the aggregate.
  regionalFetchEvidenceValid += 1;

  for (const model of models) {
    const meta = evidence.provenanceAudit.modelMetadata[model.key];
    const globalFreshness = freshnessResults[model.key];
    const missingFlags = [
      `${model.key}-response-model-not-reported`,
      `${model.key}-issued-at-not-reported`
    ];
    // Global model metadata may establish cycle freshness, but cannot fill
    // per-region responseModel / issuedAt fields that the provider did not return.
    const regionalAssessment = {
      ...globalFreshness,
      status: "review-required",
      publishEligible: false,
      flags: [...globalFreshness.flags, ...missingFlags]
    };
    const incoming = {
      modelInitialisedAt: meta.lastRunInitialisationTime,
      modelModifiedAt: meta.lastRunModificationTime
    };
    const decision = assessPublicationCandidate(regionalAssessment, null, incoming);
    assert.equal(decision.decision, "hold");
    assert.equal(decision.publishEligible, false);
    held += 1;
    laneResults.push({
      regionId: region.id,
      countryCode: region.countryCode,
      model: model.key,
      globalCycleFreshness: globalFreshness.status,
      regionalProvenance: "incomplete",
      missingFields: ["responseModel", "issuedAt"],
      publicationDecision: decision.decision
    });
  }
}
eligible = laneResults.filter(row => row.publicationDecision === "publish").length;
assert.equal(timezoneValid, 80);
assert.equal(regionalFetchEvidenceValid, 80);
assert.equal(laneResults.length, 160);
assert.equal(eligible, 0);
assert.equal(held, 160);

const report = {
  auditId: "B2.13.15-REAL-SOURCE-PUBLICATION-READINESS",
  status: "complete-with-publication-block",
  evidenceType: "real-source-audit-artifacts-snapshot; no live data refetch in this gate",
  auditNow,
  evidenceReferences: {
    availability: {
      auditId: evidence.availabilityAudit.auditId,
      artifactId: evidence.availabilityAudit.artifactId,
      sha256: evidence.availabilityAudit.artifactSha256,
      runAt: evidence.availabilityAudit.runAt
    },
    provenance: {
      auditId: evidence.provenanceAudit.auditId,
      artifactId: evidence.provenanceAudit.artifactId,
      sha256: evidence.provenanceAudit.artifactSha256,
      completedAt: evidence.provenanceAudit.completedAt
    }
  },
  scope: { countries: registry.countries.length, regions: regions.length, countryCounts },
  realSourceAvailability: {
    completeRegions: evidence.availabilityAudit.summary.complete,
    weeklyCoverage100Regions: evidence.availabilityAudit.summary.weeklyCoverage100,
    monthlyCoverage100Regions: evidence.availabilityAudit.summary.monthlyCoverage100,
    availabilityFlags: evidence.availabilityAudit.summary.regionsWithAvailabilityFlags
  },
  provenance: {
    requestedModelMatchRegions: evidence.provenanceAudit.summary.requestedModelMatch,
    validRegionalFetchTimestampRegions: evidence.provenanceAudit.summary.regionalFetchTimeValid,
    regionsWithMissingProviderProvenance: evidence.provenanceAudit.summary.withMissingProviderProvenance,
    missingFieldCounts: evidence.provenanceAudit.missingByModelAndField,
    totalFlags: evidence.provenanceAudit.provenanceFlagCount
  },
  globalModelFreshness: Object.fromEntries(models.map(model => [model.key, {
    status: freshnessResults[model.key].status,
    ageHours: freshnessResults[model.key].ageSeconds / 3600,
    maxAgeHours: freshnessResults[model.key].maxAgeSeconds / 3600,
    modelInitialisedAt: freshnessResults[model.key].modelInitialisedAt,
    modelModifiedAt: freshnessResults[model.key].modelModifiedAt,
    fetchedAt: freshnessResults[model.key].fetchedAt
  }])),
  publicationGate: {
    sourceLanes: laneResults.length,
    globalModelCyclesFresh: 2,
    eligible: eligible,
    heldForMissingRegionalProvenance: held,
    holdReason: "per-region responseModel and issuedAt are absent; global metadata does not substitute for per-region provenance"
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
  globalModelCyclesFresh: 2,
  eligible: report.publicationGate.eligible,
  heldForMissingRegionalProvenance: report.publicationGate.heldForMissingRegionalProvenance,
  missingFieldCounts: report.provenance.missingFieldCounts,
  output: "artifacts/b2-13/real-source-publication-readiness.json"
}, null, 2));
