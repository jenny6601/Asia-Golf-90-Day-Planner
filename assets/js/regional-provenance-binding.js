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



/**
 * Validate a Seasonal Forecast API response against the documented request
 * contract. The API schema does not promise response.model or issuedAt;
 * requested model + exact request URL + lane-specific response shape + the
 * matching global model metadata are retained as separate evidence.
 * This is audit-only and never enables publication.
 */
export function assessSeasonalRequestContract({
  regionId, requestedModel, requestUrl, requestStartedAt, fetchedAt,
  httpStatus, responsePayload, metadata, auditNow = new Date().toISOString()
}) {
  const allowed = {
    ecmwf_ec46: { section: "weekly", signalFields: [
      "temperature_2m_anomaly", "precipitation_anomaly", "precipitation_efi"
    ] },
    ecmwf_seas5: { section: "monthly", signalFields: [
      "temperature_2m_anomaly", "precipitation_anomaly"
    ] }
  };
  const flags = [];
  const policy = MODEL_POLICY[requestedModel];
  const contract = allowed[requestedModel];
  let parsedUrl = null;
  try { parsedUrl = new URL(requestUrl); } catch { flags.push("request-url-invalid"); }
  if (!policy || !contract) flags.push("unsupported-requested-model");
  if (parsedUrl && parsedUrl.searchParams.get("models") !== requestedModel) {
    flags.push("request-model-parameter-mismatch");
  }
  const parseTime = value => typeof value === "string" && Number.isFinite(Date.parse(value))
    ? Date.parse(value) : null;
  const startedMs = parseTime(requestStartedAt);
  const fetchedMs = parseTime(fetchedAt);
  if (startedMs === null) flags.push("request-start-time-invalid");
  if (fetchedMs === null) flags.push("response-fetch-time-invalid");
  if (startedMs !== null && fetchedMs !== null && fetchedMs < startedMs) {
    flags.push("response-fetch-before-request-start");
  }
  if (httpStatus !== 200) flags.push("http-response-not-200");
  if (!responsePayload || typeof responsePayload !== "object" || Array.isArray(responsePayload)) {
    flags.push("response-payload-invalid");
  }
  const section = contract ? responsePayload?.[contract.section] : null;
  const times = Array.isArray(section?.time) ? section.time : [];
  if (!times.length || times.some(value => typeof value !== "string" ||
      !/^\\d{4}-\\d{2}-\\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)))) {
    flags.push("lane-time-axis-invalid");
  }
  const numericSignalFields = contract ? contract.signalFields.filter(key =>
    Array.isArray(section?.[key]) && section[key].length === times.length &&
    section[key].some(value => typeof value === "number" && Number.isFinite(value))
  ) : [];
  if (!numericSignalFields.length) flags.push("lane-signal-fields-missing");
  const explicitResponseModel = typeof responsePayload?.model === "string"
    ? responsePayload.model : null;
  if (explicitResponseModel && explicitResponseModel !== requestedModel) {
    flags.push("explicit-response-model-mismatch");
  }
  if (metadata?.status !== "available") flags.push("global-model-metadata-unavailable");
  if (metadata?.model !== requestedModel) flags.push("global-metadata-model-mismatch");
  const freshness = policy && metadata?.model === requestedModel
    ? assessSourceFreshness({
        requestedModel, expectedModel: requestedModel,
        modelInitialisedAt: metadata.lastRunInitialisationTime,
        modelModifiedAt: metadata.lastRunModificationTime,
        fetchedAt: metadata.fetchedAt,
        updateIntervalSeconds: policy.updateIntervalSeconds,
        graceSeconds: policy.graceSeconds,
        now: auditNow
      }) : null;
  if (!freshness || freshness.status !== "fresh") flags.push("global-model-cycle-not-fresh");
  const metadataFetchedMs = parseTime(metadata?.fetchedAt);
  if (metadataFetchedMs === null) flags.push("global-metadata-fetch-time-invalid");
  if (metadataFetchedMs !== null && startedMs !== null && metadataFetchedMs > startedMs) {
    flags.push("global-metadata-not-fetched-before-regional-request");
  }
  const valid = flags.length === 0;
  return {
    schemaVersion: 1,
    regionId: regionId ?? null,
    requestedModel: requestedModel ?? null,
    lane: contract?.section ?? null,
    contractStatus: valid ? "request-and-model-cycle-verified" : "review-required",
    flags,
    request: {
      url: requestUrl ?? null,
      modelParameter: parsedUrl?.searchParams.get("models") ?? null,
      startedAt: requestStartedAt ?? null,
      httpStatus: Number.isInteger(httpStatus) ? httpStatus : null,
      fetchedAt: fetchedAt ?? null
    },
    response: {
      payloadSchemaValid: !flags.includes("response-payload-invalid") &&
        !flags.includes("lane-time-axis-invalid") && !flags.includes("lane-signal-fields-missing"),
      timeCount: times.length,
      numericSignalFields,
      responseModelEcho: explicitResponseModel,
      responseModelEchoRequiredByApiSchema: false,
      providerIssuedAt: null,
      providerIssuedAtRequiredByApiSchema: false,
      generationTimeMs: Number.isFinite(responsePayload?.generationtime_ms)
        ? responsePayload.generationtime_ms : null
    },
    globalModelEvidence: {
      model: metadata?.model ?? null,
      metadataFetchedAt: metadata?.fetchedAt ?? null,
      modelInitialisedAt: metadata?.lastRunInitialisationTime ?? null,
      modelModifiedAt: metadata?.lastRunModificationTime ?? null,
      modelAvailableAt: metadata?.lastRunAvailabilityTime ?? null,
      freshness
    },
    publicationEligible: false
  };
}
