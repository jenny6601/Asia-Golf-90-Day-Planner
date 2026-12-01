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
  regionId, requestedModel, regionalFetchStatus, regionalFetchedAt,
  metadata, auditNow = new Date().toISOString()
}) {
  const flags = [];
  const policy = MODEL_POLICY[requestedModel];
  if (typeof regionId !== "string" || !regionId.trim()) flags.push("region-id-missing");
  if (!policy) flags.push("unsupported-requested-model");
  if (regionalFetchStatus !== "success") flags.push("regional-request-not-successful");
  const regionalFetchMs = parse(regionalFetchedAt);
  const metadataFetchMs = parse(metadata?.fetchedAt);
  const initialisedMs = parse(metadata?.lastRunInitialisationTime);
  const modifiedMs = parse(metadata?.lastRunModificationTime);
  const availableMs = parse(metadata?.lastRunAvailabilityTime);
  if (metadata?.status !== "available") flags.push("global-model-metadata-unavailable");
  if (metadata?.model !== requestedModel) flags.push("global-metadata-model-mismatch");
  if (metadataFetchMs === null) flags.push("global-metadata-fetch-time-missing");
  if (regionalFetchMs === null) flags.push("regional-fetch-time-missing");
  if (initialisedMs === null) flags.push("model-initialisation-time-missing");
  if (modifiedMs === null) flags.push("model-modification-time-missing");
  if (availableMs === null) flags.push("model-availability-time-missing");
  if (metadataFetchMs !== null && regionalFetchMs !== null && metadataFetchMs > regionalFetchMs) {
    flags.push("metadata-snapshot-after-regional-fetch");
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
    providerResponseModelEcho: null,
    providerIssuedAt: null,
    freshness,
    publicationEligible: false,
    publicationNote: "Audit-only binding; publication remains disabled pending full gate integration and acceptance."
  };
}
