import { comparePublicationOrder } from "./source-freshness-guard.js";

const parseTime = value => {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * B2.13.28 shadow-only publication evaluator.
 * Validates a regional API request contract and model-cycle metadata, then
 * compares ordering with the current lane. It never mutates or publishes.
 */
export function assessRegionalLaneShadowPublication({
  regionId, expectedModel, contractAudit, currentRecord = null
}) {
  const flags = [];
  const request = contractAudit?.request ?? {};
  const response = contractAudit?.response ?? {};
  const metadata = contractAudit?.globalModelEvidence ?? {};
  const freshness = metadata?.freshness;
  const model = contractAudit?.requestedModel;

  if (typeof regionId !== "string" || !regionId.trim()) flags.push("region-id-missing");
  if (!expectedModel || model !== expectedModel) flags.push("requested-model-mismatch");
  if (contractAudit?.regionId !== regionId) flags.push("region-id-contract-mismatch");
  if (contractAudit?.contractStatus !== "request-and-model-cycle-verified") {
    flags.push("request-contract-not-verified");
  }
  if (Array.isArray(contractAudit?.flags) && contractAudit.flags.length) {
    flags.push(...contractAudit.flags.map(flag => "contract:" + flag));
  }
  if (request.modelParameter !== expectedModel) flags.push("request-model-parameter-mismatch");
  if (request.httpStatus !== 200) flags.push("regional-http-not-200");
  const started = parseTime(request.startedAt);
  const fetched = parseTime(request.fetchedAt);
  const metadataFetched = parseTime(metadata.metadataFetchedAt);
  const initialised = parseTime(metadata.modelInitialisedAt);
  const modified = parseTime(metadata.modelModifiedAt);
  if (started === null) flags.push("request-start-time-invalid");
  if (fetched === null) flags.push("regional-fetch-time-invalid");
  if (started !== null && fetched !== null && fetched < started) flags.push("regional-fetch-before-request-start");
  if (metadataFetched === null) flags.push("metadata-fetch-time-invalid");
  if (metadataFetched !== null && started !== null && metadataFetched > started) {
    flags.push("metadata-snapshot-after-request-start");
  }
  if (metadata.model !== expectedModel) flags.push("global-metadata-model-mismatch");
  if (initialised === null) flags.push("model-initialisation-time-invalid");
  if (modified === null) flags.push("model-modification-time-invalid");
  if (freshness?.status !== "fresh" || freshness?.publishEligible !== true) {
    flags.push("global-model-cycle-not-fresh");
  }
  if (response.payloadSchemaValid !== true) flags.push("response-payload-contract-invalid");

  const uniqueFlags = [...new Set(flags)];
  if (uniqueFlags.length) {
    return {
      decision: "hold", shadowEligible: false, idempotent: false,
      retainCurrent: !!currentRecord, regionId: regionId ?? null,
      model: expectedModel ?? null, flags: uniqueFlags, reason: "shadow-evidence-incomplete"
    };
  }

  const incomingRecord = {
    modelInitialisedAt: metadata.modelInitialisedAt,
    modelModifiedAt: metadata.modelModifiedAt,
    regionalFetchedAt: request.fetchedAt,
    requestStartedAt: request.startedAt,
    model: expectedModel
  };
  const order = comparePublicationOrder(currentRecord, incomingRecord);
  if (order.decision === "publish") {
    return {
      decision: "shadow-eligible", shadowEligible: true, idempotent: false,
      retainCurrent: false, regionId, model: expectedModel,
      incomingRecord, flags: [], reason: order.reason,
      publicationEnabled: false
    };
  }
  if (order.decision === "retain-current" && order.reason === "identical-model-version") {
    return {
      decision: "retain-current", shadowEligible: true, idempotent: true,
      retainCurrent: true, regionId, model: expectedModel,
      incomingRecord, flags: [], reason: "identical-model-version",
      publicationEnabled: false
    };
  }
  return {
    decision: "retain-current", shadowEligible: false, idempotent: false,
    retainCurrent: !!currentRecord, regionId, model: expectedModel,
    incomingRecord, flags: [order.reason], reason: order.reason,
    publicationEnabled: false
  };
}

/** Evaluate each supplied lane independently; no lane can block its pair. */
export function auditRegionalShadowPublicationBatch({ lanes = [], currentRecords = {} }) {
  const results = lanes.map(lane => {
    const key = (lane?.regionId ?? "") + "::" + (lane?.model ?? "");
    return {
      regionId: lane?.regionId ?? null,
      model: lane?.model ?? null,
      key,
      ...assessRegionalLaneShadowPublication({
        regionId: lane?.regionId,
        expectedModel: lane?.model,
        contractAudit: lane?.contractAudit,
        currentRecord: currentRecords[key] ?? null
      })
    };
  });
  return {
    expectedLaneCount: lanes.length,
    shadowEligibleLanes: results.filter(row => row.shadowEligible).length,
    newShadowEligibleLanes: results.filter(row => row.shadowEligible && !row.idempotent).length,
    idempotentLanes: results.filter(row => row.idempotent).length,
    heldLanes: results.filter(row => !row.shadowEligible).length,
    publicationEnabled: false,
    results
  };
}
