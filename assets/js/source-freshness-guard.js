/**
 * B2.13.12 publication freshness guard.
 * Standalone policy only: deliberately not wired into production forecast/UI.
 * Model cycle time and provider modification time are distinct from request fetch time.
 */
const parseTime = value => {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export function assessSourceFreshness({
  requestedModel, expectedModel, modelInitialisedAt, modelModifiedAt,
  fetchedAt, updateIntervalSeconds, now = new Date().toISOString(),
  graceSeconds = 0
}) {
  const flags = [];
  if (!expectedModel || requestedModel !== expectedModel) flags.push("requested-model-mismatch");
  const init = parseTime(modelInitialisedAt);
  const modified = parseTime(modelModifiedAt);
  const fetched = parseTime(fetchedAt);
  const current = parseTime(now);
  if (init === null) flags.push("model-initialisation-time-missing-or-invalid");
  if (modified === null) flags.push("model-modification-time-missing-or-invalid");
  if (fetched === null) flags.push("fetch-time-missing-or-invalid");
  if (current === null) flags.push("audit-time-missing-or-invalid");
  if (!Number.isFinite(updateIntervalSeconds) || updateIntervalSeconds <= 0) flags.push("update-interval-invalid");
  if (!Number.isFinite(graceSeconds) || graceSeconds < 0) flags.push("grace-period-invalid");
  if (modified !== null && fetched !== null && modified > fetched + 5 * 60 * 1000) {
    flags.push("model-modification-after-fetch");
  }
  if (init !== null && modified !== null && init > modified) {
    flags.push("initialisation-after-modification");
  }
  const ageSeconds = modified !== null && current !== null ? (current - modified) / 1000 : null;
  if (ageSeconds !== null && ageSeconds < 0) flags.push("model-modification-in-future");
  const maxAgeSeconds = Number.isFinite(updateIntervalSeconds) && updateIntervalSeconds > 0 &&
    Number.isFinite(graceSeconds) && graceSeconds >= 0 ? updateIntervalSeconds + graceSeconds : null;
  const usable = flags.length === 0 && ageSeconds !== null && maxAgeSeconds !== null;
  const status = !usable ? "review-required" : ageSeconds <= maxAgeSeconds ? "fresh" : "stale";
  return {
    status, publishEligible: status === "fresh", flags,
    requestedModel: requestedModel ?? null, expectedModel: expectedModel ?? null,
    modelInitialisedAt: modelInitialisedAt ?? null,
    modelModifiedAt: modelModifiedAt ?? null, fetchedAt: fetchedAt ?? null,
    ageSeconds: ageSeconds === null ? null : Number(ageSeconds.toFixed(1)),
    updateIntervalSeconds: updateIntervalSeconds ?? null,
    graceSeconds: graceSeconds ?? null, maxAgeSeconds
  };
}

/**
 * Compare incoming evidence with the currently published evidence.
 * Older model cycles or older modifications can never replace newer records.
 * Missing ordering timestamps are review-only and cannot be published.
 */
export function comparePublicationOrder(current, incoming) {
  const currentInit = parseTime(current?.modelInitialisedAt);
  const incomingInit = parseTime(incoming?.modelInitialisedAt);
  const currentModified = parseTime(current?.modelModifiedAt);
  const incomingModified = parseTime(incoming?.modelModifiedAt);
  if (incomingInit === null || incomingModified === null) {
    return { decision: "review-required", publishEligible: false, reason: "incoming-ordering-timestamp-missing" };
  }
  if (currentInit === null || currentModified === null) {
    return { decision: "publish", publishEligible: true, reason: "no-valid-current-record" };
  }
  if (incomingInit < currentInit) {
    return { decision: "reject", publishEligible: false, reason: "older-model-cycle" };
  }
  if (incomingInit === currentInit && incomingModified < currentModified) {
    return { decision: "reject", publishEligible: false, reason: "older-modification-same-cycle" };
  }
  if (incomingInit === currentInit && incomingModified === currentModified) {
    return { decision: "retain-current", publishEligible: false, reason: "identical-model-version" };
  }
  return { decision: "publish", publishEligible: true, reason: "incoming-version-not-older" };
}

export function assessPublicationCandidate(sourceAssessment, current, incoming) {
  if (!sourceAssessment?.publishEligible) {
    return { decision: "hold", publishEligible: false, reason: "source-not-fresh-or-provenance-incomplete" };
  }
  const order = comparePublicationOrder(current, incoming);
  return { ...order, publishEligible: order.publishEligible };
}


/**
 * Strict per-region/per-model publication gate.
 * Global freshness alone is insufficient: the exact regional request must
 * carry its own fetch timestamp and provider provenance. Missing fields hold
 * the lane; this function is audit policy only and is not wired to production.
 */
export function assessRegionalLanePublication({
  regionId, requestedModel, expectedModel, regionalRequestStatus,
  regionalFetchedAt, providerResponseModel, providerIssuedAt,
  sourceFreshness, currentRecord = null, incomingRecord = null
}) {
  const flags = [];
  const fetched = parseTime(regionalFetchedAt);
  if (typeof regionId !== "string" || !regionId.trim()) flags.push("region-id-missing");
  if (!expectedModel || requestedModel !== expectedModel) flags.push("requested-model-mismatch");
  if (regionalRequestStatus !== "success") flags.push("regional-request-not-successful");
  if (fetched === null) flags.push("regional-fetch-timestamp-missing-or-invalid");
  if (providerResponseModel !== expectedModel) flags.push(
    providerResponseModel ? "provider-response-model-mismatch" : "provider-response-model-not-reported"
  );
  if (parseTime(providerIssuedAt) === null) flags.push("provider-issued-at-missing-or-invalid");
  if (!sourceFreshness?.publishEligible) flags.push("global-source-not-fresh");
  if (flags.length) {
    return { decision: "hold", publishEligible: false, flags, regionId: regionId ?? null, model: expectedModel ?? null };
  }
  const order = assessPublicationCandidate(sourceFreshness, currentRecord, incomingRecord);
  return {
    ...order, flags: order.publishEligible ? [] : [order.reason],
    regionId, model: expectedModel
  };
}


/**
 * B2.13.22 regional lane update transition.
 * A failed, stale, incomplete, duplicate, or older update must never erase
 * the last known-good lane record. This is an audit/policy helper only.
 */
export function resolveRegionalLaneUpdate({
  requestStatus, sourceAssessment, currentRecord = null, incomingRecord = null
}) {
  const hasCurrent = parseTime(currentRecord?.modelInitialisedAt) !== null &&
    parseTime(currentRecord?.modelModifiedAt) !== null;
  const retain = reason => ({
    decision: hasCurrent ? "retain-current" : "hold",
    publishEligible: false,
    retainCurrent: hasCurrent,
    reason
  });

  if (requestStatus !== "success") return retain("incoming-request-not-successful");
  if (!sourceAssessment?.publishEligible) return retain("incoming-source-not-publishable");

  const order = comparePublicationOrder(currentRecord, incomingRecord);
  if (order.decision === "publish") {
    return { ...order, retainCurrent: false };
  }
  if (order.decision === "retain-current") {
    return { ...order, retainCurrent: hasCurrent };
  }
  return {
    decision: hasCurrent ? "retain-current" : "hold",
    publishEligible: false,
    retainCurrent: hasCurrent,
    reason: order.reason
  };
}


/**
 * B2.13.23 deterministic batch replay for independent region/model lanes.
 * Returns a new record map; never mutates the supplied snapshot.
 * Intended for audit/simulation until separately approved for integration.
 */
export function applyRegionalLaneBatch({ currentRecords = {}, updates = [] }) {
  const nextRecords = { ...currentRecords };
  const results = [];
  for (const update of updates) {
    const regionId = typeof update?.regionId === "string" ? update.regionId.trim() : "";
    const model = typeof update?.model === "string" ? update.model.trim() : "";
    if (!regionId || !model) {
      results.push({ decision: "hold", publishEligible: false, retainCurrent: false, reason: "region-or-model-key-missing" });
      continue;
    }
    const key = regionId + "::" + model;
    const currentRecord = nextRecords[key] ?? null;
    const result = resolveRegionalLaneUpdate({
      requestStatus: update.requestStatus,
      sourceAssessment: update.sourceAssessment,
      currentRecord,
      incomingRecord: update.incomingRecord
    });
    if (result.decision === "publish") nextRecords[key] = { ...update.incomingRecord };
    results.push({ regionId, model, key, ...result });
  }
  return { records: nextRecords, results };
}


/**
 * B2.13.24 read-only coverage audit for regional model lane snapshots.
 * It reports missing, unexpected, duplicate and malformed records without
 * modifying or silently repairing the supplied snapshot.
 */
export function auditRegionalLaneCoverage({
  expectedRegionIds = [], models = [], laneRecords = []
}) {
  const expectedRegions = [...new Set(expectedRegionIds.filter(
    value => typeof value === "string" && value.trim()
  ).map(value => value.trim()))];
  const expectedModels = [...new Set(models.filter(
    value => typeof value === "string" && value.trim()
  ).map(value => value.trim()))];
  const expectedKeys = new Set(expectedRegions.flatMap(regionId =>
    expectedModels.map(model => regionId + "::" + model)
  ));
  const seen = new Map();
  const malformed = [];
  const unexpected = [];
  for (const record of laneRecords) {
    const regionId = typeof record?.regionId === "string" ? record.regionId.trim() : "";
    const model = typeof record?.model === "string" ? record.model.trim() : "";
    if (!regionId || !model) {
      malformed.push({ regionId: regionId || null, model: model || null, reason: "region-or-model-key-missing" });
      continue;
    }
    const key = regionId + "::" + model;
    seen.set(key, (seen.get(key) || 0) + 1);
    if (!expectedKeys.has(key)) unexpected.push(key);
  }
  const duplicates = [...seen.entries()].filter(([, count]) => count > 1)
    .map(([key, count]) => ({ key, count }));
  const present = new Set([...seen.keys()].filter(key => expectedKeys.has(key)));
  const missing = [...expectedKeys].filter(key => !present.has(key));
  const invalid = laneRecords.filter(record =>
    typeof record?.regionId === "string" && typeof record?.model === "string" &&
    record.regionId.trim() && record.model.trim() &&
    (parseTime(record?.modelInitialisedAt) === null || parseTime(record?.modelModifiedAt) === null)
  ).map(record => record.regionId.trim() + "::" + record.model.trim());
  const complete = missing.length === 0 && unexpected.length === 0 &&
    duplicates.length === 0 && malformed.length === 0 && invalid.length === 0 &&
    expectedKeys.size === expectedRegions.length * expectedModels.length;
  return {
    complete,
    expectedRegionCount: expectedRegions.length,
    expectedModelCount: expectedModels.length,
    expectedLaneCount: expectedKeys.size,
    observedRecordCount: laneRecords.length,
    uniqueExpectedLaneCount: present.size,
    missing, unexpected: [...new Set(unexpected)], duplicates, malformed,
    invalid: [...new Set(invalid)]
  };
}



/**
 * B2.13.25 read-only real-evidence readiness summary.
 * Keeps aggregate evidence aggregate: it never invents per-region provider
 * response details when the upstream immutable artifact exposes counts only.
 */
export function auditRealRegionalPublicationReadiness({
  expectedRegionIds = [], models = [], regionalEvidence = {}, globalFreshnessByModel = {}
}) {
  const regionIds = [...new Set(expectedRegionIds.filter(
    value => typeof value === "string" && value.trim()
  ).map(value => value.trim()))];
  const modelIds = [...new Set(models.filter(
    value => typeof value === "string" && value.trim()
  ).map(value => value.trim()))];
  const expectedRegions = regionIds.length;
  const expectedLanes = expectedRegions * modelIds.length;
  const boundedCount = value => Number.isInteger(value) && value >= 0 && value <= expectedRegions ? value : null;
  const completeRegions = boundedCount(regionalEvidence.completeRegions);
  const modelMatchRegions = boundedCount(regionalEvidence.modelMatchRegions);
  const validFetchRegions = boundedCount(regionalEvidence.validRegionalFetchTimeRegions);
  const byModel = {};
  let globallyFreshLanes = 0;
  let staleOrUnverifiedGlobalLanes = 0;
  let missingResponseModelLanes = 0;
  let missingIssuedAtLanes = 0;
  for (const model of modelIds) {
    const key = model.includes("ec46") ? "ec46" : model.includes("seas5") ? "seas5" : model;
    const responseMissing = boundedCount(regionalEvidence[`missing${key === "ec46" ? "Ec46" : key === "seas5" ? "Seas5" : ""}ResponseModel`]);
    const issuedMissing = boundedCount(regionalEvidence[`missing${key === "ec46" ? "Ec46" : key === "seas5" ? "Seas5" : ""}IssuedAt`]);
    const freshness = globalFreshnessByModel[model];
    const globallyFresh = freshness?.publishEligible === true;
    if (globallyFresh) globallyFreshLanes += expectedRegions;
    else staleOrUnverifiedGlobalLanes += expectedRegions;
    if (responseMissing !== null) missingResponseModelLanes += responseMissing;
    if (issuedMissing !== null) missingIssuedAtLanes += issuedMissing;
    byModel[model] = {
      globalFreshness: globallyFresh ? "fresh" : "stale-or-unverified",
      globallyFreshRegions: globallyFresh ? expectedRegions : 0,
      missingProviderResponseModelRegions: responseMissing,
      missingProviderIssuedAtRegions: issuedMissing
    };
  }
  const aggregateEvidenceValid = completeRegions !== null &&
    modelMatchRegions !== null && validFetchRegions !== null &&
    modelIds.every(model => byModel[model].missingProviderResponseModelRegions !== null &&
      byModel[model].missingProviderIssuedAtRegions !== null);
  const regionalRequestCoverageLanes = aggregateEvidenceValid ? completeRegions * modelIds.length : null;
  const regionalProvenanceCompleteLanes = aggregateEvidenceValid
    ? modelIds.reduce((sum, model) => sum + Math.max(0,
      expectedRegions - byModel[model].missingProviderResponseModelRegions -
      byModel[model].missingProviderIssuedAtRegions), 0)
    : null;
  const eligible = aggregateEvidenceValid && modelMatchRegions === expectedRegions &&
    validFetchRegions === expectedRegions && globallyFreshLanes === expectedLanes &&
    missingResponseModelLanes === 0 && missingIssuedAtLanes === 0
      ? expectedLanes : 0;
  return {
    complete: aggregateEvidenceValid,
    expectedRegionCount: expectedRegions,
    expectedModelCount: modelIds.length,
    expectedLaneCount: expectedLanes,
    aggregateEvidenceOnly: true,
    regionRequestCoverage: {
      completeRegions, modelMatchRegions, validRegionalFetchTimeRegions: validFetchRegions,
      completeRequestLanes: regionalRequestCoverageLanes
    },
    globalFreshness: { freshLanes: globallyFreshLanes, staleOrUnverifiedLanes: staleOrUnverifiedGlobalLanes },
    providerProvenance: {
      missingResponseModelLanes: missingResponseModelLanes || null,
      missingIssuedAtLanes: missingIssuedAtLanes || null,
      completeLanes: regionalProvenanceCompleteLanes
    },
    eligibleLanes: eligible,
    heldLanes: expectedLanes - eligible,
    byModel
  };
}
