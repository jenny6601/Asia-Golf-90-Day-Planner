import fs from "node:fs";
import assert from "node:assert/strict";
import {
  assessSourceFreshness,
  comparePublicationOrder,
  assessPublicationCandidate
} from "../assets/js/source-freshness-guard.js";

const registry = JSON.parse(fs.readFileSync("config/global/weather-subregions.json", "utf8"));
const auditNow = "2026-12-02T12:00:00Z";
const regionRows = registry.countries.flatMap(country =>
  (country.subregions || []).map(region => ({ countryCode: country.countryCode, ...region }))
);
assert.equal(registry.countries.length, 8, "scope must remain exactly eight countries");
assert.equal(regionRows.length, 80, "scope must remain exactly 80 subregions");
assert.equal(new Set(regionRows.map(r => r.id)).size, 80, "subregion IDs must be unique");

const countryCounts = Object.fromEntries(registry.countries.map(country => [
  country.countryCode, (country.subregions || []).length
]));
const expectedCounts = { JP: 37, KR: 6, CN: 7, VN: 6, TH: 7, MY: 8, SG: 1, ID: 8 };
assert.deepEqual(countryCounts, expectedCounts, "country distribution changed unexpectedly");

let timezoneValidated = 0;
for (const region of regionRows) {
  const timezone = region.candidateCoordinates?.timezone;
  assert.ok(typeof timezone === "string" && timezone.length > 0, `missing timezone: ${region.id}`);
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit"
  });
  const parts = formatter.formatToParts(new Date(auditNow));
  assert.ok(parts.some(part => part.type === "year"), `timezone did not format: ${region.id}`);
  timezoneValidated += 1;
}

const horizons = {
  weekly: Array.from({ length: 25 }, (_, i) => i + 17),
  explicitGap: Array.from({ length: 4 }, (_, i) => i + 42),
  monthly: Array.from({ length: 45 }, (_, i) => i + 46)
};
assert.equal(horizons.weekly[0], 17);
assert.equal(horizons.weekly.at(-1), 41);
assert.equal(horizons.explicitGap[0], 42);
assert.equal(horizons.explicitGap.at(-1), 45);
assert.equal(horizons.monthly[0], 46);
assert.equal(horizons.monthly.at(-1), 90);
const coveredDays = new Set([...horizons.weekly, ...horizons.monthly]);
assert.equal(coveredDays.size, 70);
for (const day of horizons.explicitGap) assert.equal(coveredDays.has(day), false, `D${day} must remain uncovered`);

const models = [
  {
    key: "EC46", model: "ecmwf_ec46", interval: 86400, grace: 43200,
    current: { modelInitialisedAt: "2026-12-02T00:00:00Z", modelModifiedAt: "2026-12-02T08:00:00Z" },
    fresh: { modelInitialisedAt: "2026-12-02T00:00:00Z", modelModifiedAt: "2026-12-02T08:00:00Z", fetchedAt: "2026-12-02T08:10:00Z" },
    old: { modelInitialisedAt: "2026-12-01T00:00:00Z", modelModifiedAt: "2026-12-02T09:00:00Z", fetchedAt: "2026-12-02T09:10:00Z" }
  },
  {
    key: "SEAS5", model: "ecmwf_seas5", interval: 2678400, grace: 604800,
    current: { modelInitialisedAt: "2026-11-01T00:00:00Z", modelModifiedAt: "2026-11-05T12:00:00Z" },
    fresh: { modelInitialisedAt: "2026-11-01T00:00:00Z", modelModifiedAt: "2026-11-05T12:00:00Z", fetchedAt: "2026-11-05T12:10:00Z" },
    old: { modelInitialisedAt: "2026-10-01T00:00:00Z", modelModifiedAt: "2026-11-06T12:00:00Z", fetchedAt: "2026-11-06T12:10:00Z" }
  }
];

const results = { regions: regionRows.length, sourceLanes: 0, freshAccepted: 0, olderCyclesRejected: 0, missingMetadataHeld: 0 };
const laneResults = [];
for (const region of regionRows) {
  for (const model of models) {
    const freshAssessment = assessSourceFreshness({
      requestedModel: model.model, expectedModel: model.model, ...model.fresh,
      updateIntervalSeconds: model.interval, graceSeconds: model.grace, now: auditNow
    });
    assert.equal(freshAssessment.status, "fresh", `${region.id} ${model.key}: fresh evidence should pass`);
    const freshDecision = assessPublicationCandidate(freshAssessment, null, model.fresh);
    assert.equal(freshDecision.decision, "publish", `${region.id} ${model.key}: initial valid publication`);
    results.freshAccepted += 1;

    const oldAssessment = assessSourceFreshness({
      requestedModel: model.model, expectedModel: model.model, ...model.old,
      updateIntervalSeconds: model.interval, graceSeconds: model.grace, now: auditNow
    });
    assert.equal(oldAssessment.status, "fresh", `${region.id} ${model.key}: late old cycle must be fresh by age for ordering test`);
    const oldDecision = assessPublicationCandidate(oldAssessment, model.current, model.old);
    assert.equal(oldDecision.decision, "reject", `${region.id} ${model.key}: older cycle must not overwrite`);
    assert.equal(oldDecision.reason, "older-model-cycle");
    results.olderCyclesRejected += 1;

    const missingAssessment = assessSourceFreshness({
      requestedModel: model.model, expectedModel: model.model,
      modelInitialisedAt: model.fresh.modelInitialisedAt,
      modelModifiedAt: null, fetchedAt: model.fresh.fetchedAt,
      updateIntervalSeconds: model.interval, graceSeconds: model.grace, now: auditNow
    });
    assert.equal(missingAssessment.status, "review-required");
    const missingDecision = assessPublicationCandidate(missingAssessment, null, model.fresh);
    assert.equal(missingDecision.decision, "hold");
    results.missingMetadataHeld += 1;
    results.sourceLanes += 1;
    laneResults.push({ regionId: region.id, countryCode: region.countryCode, timezone: region.candidateCoordinates.timezone, model: model.key, fresh: freshDecision.decision, oldCycle: oldDecision.decision, missingMetadata: missingDecision.decision });
  }
}
assert.equal(results.sourceLanes, 160);
assert.equal(results.freshAccepted, 160);
assert.equal(results.olderCyclesRejected, 160);
assert.equal(results.missingMetadataHeld, 160);
assert.equal(timezoneValidated, 80);

const report = {
  auditId: "B2.13.14-80-REGION-PUBLICATION-GATE-SIMULATION",
  status: "pass",
  evidenceType: "deterministic-synthetic-simulation-not-live-forecast-data",
  auditNow,
  scope: { countries: registry.countries.length, regions: regionRows.length, countryCounts },
  timezoneValidation: { validated: timezoneValidated, total: 80 },
  sourcePublicationSimulation: results,
  horizonBoundary: {
    EC46Weekly: { fromDay: 17, toDay: 41, days: horizons.weekly.length },
    explicitUncoveredGap: { fromDay: 42, toDay: 45, days: horizons.explicitGap.length, interpolated: false, published: false },
    SEAS5Monthly: { fromDay: 46, toDay: 90, days: horizons.monthly.length },
    coveredDayCount: coveredDays.size
  },
  protectedRecords: { dailyEstimateRowsRead: 0, dailyEstimateRowsWritten: 0, productionFlowConnected: false, productionUiChanged: false, deploymentPerformed: false },
  laneEvidence: laneResults
};
console.log(JSON.stringify(report, null, 2));
