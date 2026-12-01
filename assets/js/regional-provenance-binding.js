import { assessSourceFreshness } from "./source-freshness-guard.js";

const MODEL_POLICY = Object.freeze({
  ecmwf_ec46: { updateIntervalSeconds: 86400, graceSeconds: 43200 },
  ecmwf_seas5: { updateIntervalSeconds: 2678400, graceSeconds: 604800 }
});
const parse = value => {
  if (typeof value !== "string" || !value.trim()) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
};

/**
 * Bind a successful regional request to the exact requested model's global
 * metadata snapshot. Does not invent a responseModel echo or provider issuedAt.
 * This is an audit envelope only; it never authorizes production publication.
 */
export function bindRegionalModelProvenance({
  regionId, requestedModel, regionalFetchStatus, regionalRequestStartedAt = null,
  regionalFetchedAt, metadata, providerResponseModelEcho = null, providerIssuedAt = null,
  auditNow = new Date().toISOString()
}) {
  const flags = [];
  const policy = MODEL_POLICY[requestedModel];
  if (typeof regionId !== "string" || !regionId.trim()) flags.push("region-id-missing");
  if (!policy) flags.push("unsupported-requested-model");
  if (regionalFetchStatus !== "success") flags.push("regional-request-not-successful");
  const regionalRequestStartMs = parse(regionalRequestStartedAt);
  const regionalFetchMs = parse(regionalFetchedAt);
  const metadataFetchMs = parse(metadata?.fetchedAt);
  const initialisedMs = parse(metadata?.lastRunInitialisationTime);
  const modifiedMs = parse(metadata?.lastRunModificationTime);
  const availableMs = parse(metadata?.lastRunAvailabilityTime);
  if (metadata?.status !== "available") flags.push("global-model-metadata-unavailable");
  if (metadata?.model !== requestedModel) flags.push("global-metadata-model-mismatch");
  if (providerResponseModelEcho && providerResponseModelEcho !== requestedModel) {
    flags.push("provider-response-model-echo-mismatch");
  }
  if (metadataFetchMs === null) flags.push("global-metadata-fetch-time-missing");
  if (regionalRequestStartMs === null) flags.push("regional-request-start-time-missing");
  if (regionalFetchMs === null) flags.push("regional-fetch-time-missing");
  if (initialisedMs === null) flags.push("model-initialisation-time-missing");
  if (modifiedMs === null) flags.push("model-modification-time-missing");
  if (availableMs === null) flags.push("model-availability-time-missing");
  if (metadataFetchMs !== null && regionalRequestStartMs !== null && metadataFetchMs > regionalRequestStartMs) {
    flags.push("metadata-snapshot-after-regional-request-start");
  }
  if (modifiedMs !== null && metadataFetchMs !== null && modifiedMs > metadataFetchMs + 5 * 60 * 1000) {
    flags.push("metadata-modification-after-metadata-fetch");
  }
  const freshness = policy && metadata?.model === requestedModel
    ? assessSourceFreshness({
        requestedModel, expectedModel: requestedModel,
        modelInitialisedAt: metadata.lastRunInitialisationTime,
        modelModifiedAt: metadata.lastRunModificationTime,
        fetchedAt: metadata.fetchedAt,
        updateIntervalSeconds: policy.updateIntervalSeconds,
        graceSeconds: policy.graceSeconds,
        now: auditNow
      })
    : null;
  if (freshness && freshness.status !== "fresh") flags.push("global-model-cycle-not-fresh");
  const valid = flags.length === 0;
  return {
    schemaVersion: 1,
    regionId: regionId ?? null,
    requestedModel: requestedModel ?? null,
    provenanceStatus: valid ? "bound-to-request-and-global-model-cycle" : "review-required",
    flags,
    regionalRequest: {
      status: regionalFetchStatus ?? null,
      startedAt: regionalRequestStartedAt ?? null,
      fetchedAt: regionalFetchedAt ?? null
    },
    globalModelEvidence: {
      model: metadata?.model ?? null,
      metadataFetchedAt: metadata?.fetchedAt ?? null,
      modelInitialisedAt: metadata?.lastRunInitialisationTime ?? null,
      modelModifiedAt: metadata?.lastRunModificationTime ?? null,
      modelAvailableAt: metadata?.lastRunAvailabilityTime ?? null,
      metadataUrl: metadata?.metadataUrl ?? null
    },
    providerResponseModelEcho: providerResponseModelEcho ?? null,
    providerIssuedAt: providerIssuedAt ?? null,
    providerFieldCompleteness: {
      responseModelEcho: providerResponseModelEcho ? "present" : "not-reported",
      issuedAt: providerIssuedAt ? "present" : "not-reported"
    },
    freshness,
    publicationEligible: false,
    publicationNote: "Audit-only binding; publication remains disabled pending full gate integration and acceptance."
  };
}


/**
 * Bind both model lanes from one actual regional seasonal record.
 * Only timestamps and provider fields present in the source record are used.
 */
export function bindRegionalSeasonalEvidence(record, { auditNow = new Date().toISOString() } = {}) {
  if (!record || typeof record !== "object" || !record.region?.id) {
    throw new TypeError("A regional seasonal evidence record is required");
  }
  const definitions = [
    { lane: "weekly", model: "ecmwf_ec46" },
    { lane: "monthly", model: "ecmwf_seas5" }
  ];
  const lanes = definitions.map(({ lane, model }) => {
    const source = record.sourceEvidence?.[lane] ?? {};
    const metadata = source.globalModelMetadata ?? null;
    const hasLaneEvidence = !!record.sourceEvidence?.[lane];
    const fetchedAt = hasLaneEvidence ? (source.fetchedAt ?? null) : (record.fetchedAt ?? null);
    const regionalFetchStatus = source.requestStatus === "failed" || !fetchedAt ? "failed" : "success";
    const binding = bindRegionalModelProvenance({
      regionId: record.region.id,
      requestedModel: source.requestedModel ?? record.modelId?.[lane] ?? null,
      regionalFetchStatus,
      regionalRequestStartedAt: source.requestStartedAt ?? null,
      regionalFetchedAt: fetchedAt,
      metadata,
      providerResponseModelEcho: source.responseModel ?? null,
      providerIssuedAt: source.issuedAt ?? null,
      auditNow
    });
    return {
      regionId: record.region.id,
      countryCode: record.region.countryCode,
      lane,
      regionalStatus: record.status,
      ...binding
    };
  });
  return {
    schemaVersion: 1,
    regionId: record.region.id,
    regionStatus: record.status,
    lanes,
    providerResponseModelEchoPresent: lanes.filter(row => row.providerFieldCompleteness.responseModelEcho === "present").length,
    providerIssuedAtPresent: lanes.filter(row => row.providerFieldCompleteness.issuedAt === "present").length,
    modelCycleBoundLanes: lanes.filter(row => row.provenanceStatus === "bound-to-request-and-global-model-cycle").length,
    publicationEligible: false
  };
}

/** Summarize a batch without changing, filtering, or publishing its source rows. */
export function summarizeRegionalSeasonalProvenance(records, options = {}) {
  if (!Array.isArray(records)) throw new TypeError("records must be an array");
  const regionalBindings = records.map(record => bindRegionalSeasonalEvidence(record, options));
  const lanes = regionalBindings.flatMap(row => row.lanes);
  return {
    schemaVersion: 1,
    regionCount: records.length,
    sourceLaneCount: lanes.length,
    modelCycleBoundLanes: lanes.filter(row => row.provenanceStatus === "bound-to-request-and-global-model-cycle").length,
    reviewRequiredLanes: lanes.filter(row => row.provenanceStatus !== "bound-to-request-and-global-model-cycle").length,
    providerResponseModelEchoPresent: lanes.filter(row => row.providerFieldCompleteness.responseModelEcho === "present").length,
    providerIssuedAtPresent: lanes.filter(row => row.providerFieldCompleteness.issuedAt === "present").length,
    publicationEligible: 0,
    regions: regionalBindings
  };
}
