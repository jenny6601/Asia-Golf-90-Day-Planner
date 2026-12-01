import test from "node:test";
import assert from "node:assert/strict";
import { bindRegionalModelProvenance } from "../assets/js/regional-provenance-binding.js";

const NOW = "2026-12-01T08:00:00.000Z";
const common = {
  regionId: "JP-OKINAWA-01",
  regionalFetchStatus: "success",
  regionalRequestStartedAt: "2026-12-01T07:55:34.000Z",
  regionalFetchedAt: "2026-12-01T07:55:34.349Z",
  auditNow: NOW
};
const metadata = (model, init, modified, available, fetchedAt = "2026-12-01T07:55:33.670Z") => ({
  model, status: "available", metadataUrl: "https://api.open-meteo.com/data/" + model + "/static/meta.json",
  fetchedAt, lastRunInitialisationTime: init, lastRunModificationTime: modified,
  lastRunAvailabilityTime: available
});
const ec46 = metadata("ecmwf_ec46", "2026-11-30T00:00:00.000Z", "2026-11-30T20:56:05.000Z", "2026-11-30T20:56:05.000Z");
const seas5 = metadata("ecmwf_seas5", "2026-11-01T00:00:00.000Z", "2026-11-05T13:05:06.000Z", "2026-11-05T13:05:06.000Z");

test("EC46 regional request binds to matching fresh global model cycle", () => {
  const result = bindRegionalModelProvenance({ ...common, requestedModel: "ecmwf_ec46", metadata: ec46 });
  assert.equal(result.provenanceStatus, "bound-to-request-and-global-model-cycle");
  assert.deepEqual(result.flags, []);
  assert.equal(result.globalModelEvidence.modelInitialisedAt, ec46.lastRunInitialisationTime);
  assert.equal(result.providerResponseModelEcho, null);
  assert.equal(result.providerIssuedAt, null);
  assert.equal(result.publicationEligible, false);
});

test("SEAS5 regional request binds to its own monthly cycle and cadence", () => {
  const result = bindRegionalModelProvenance({ ...common, requestedModel: "ecmwf_seas5", metadata: seas5 });
  assert.equal(result.provenanceStatus, "bound-to-request-and-global-model-cycle");
  assert.deepEqual(result.flags, []);
  assert.equal(result.freshness.status, "fresh");
  assert.equal(result.publicationEligible, false);
});

test("global metadata from the other model cannot certify the regional request", () => {
  const result = bindRegionalModelProvenance({ ...common, requestedModel: "ecmwf_ec46", metadata: seas5 });
  assert.equal(result.provenanceStatus, "review-required");
  assert.ok(result.flags.includes("global-metadata-model-mismatch"));
});

test("metadata snapshot retrieved after the regional forecast cannot be backdated", () => {
  const later = { ...ec46, fetchedAt: "2026-12-01T07:56:00.000Z" };
  const result = bindRegionalModelProvenance({ ...common, requestedModel: "ecmwf_ec46", metadata: later });
  assert.ok(result.flags.includes("metadata-snapshot-after-regional-request-start"));
  assert.equal(result.provenanceStatus, "review-required");
});

test("missing cycle timestamps remain missing and require review", () => {
  const incomplete = { ...ec46, lastRunInitialisationTime: null, lastRunModificationTime: null };
  const result = bindRegionalModelProvenance({ ...common, requestedModel: "ecmwf_ec46", metadata: incomplete });
  assert.equal(result.provenanceStatus, "review-required");
  assert.ok(result.flags.includes("model-initialisation-time-missing"));
  assert.ok(result.flags.includes("model-modification-time-missing"));
});

test("failed regional request cannot be marked provenance-bound", () => {
  const result = bindRegionalModelProvenance({
    ...common, regionalFetchStatus: "failed", requestedModel: "ecmwf_ec46", metadata: ec46
  });
  assert.equal(result.provenanceStatus, "review-required");
  assert.ok(result.flags.includes("regional-request-not-successful"));
});

test("unsupported model cannot inherit another model's freshness policy", () => {
  const result = bindRegionalModelProvenance({
    ...common, requestedModel: "ecmwf_seas5_hindcast", metadata: seas5
  });
  assert.equal(result.provenanceStatus, "review-required");
  assert.ok(result.flags.includes("unsupported-requested-model"));
});

test("regional and metadata fetch timestamps are both retained without fabricating issuedAt", () => {
  const result = bindRegionalModelProvenance({ ...common, requestedModel: "ecmwf_ec46", metadata: ec46 });
  assert.equal(result.regionalRequest.fetchedAt, common.regionalFetchedAt);
  assert.equal(result.globalModelEvidence.metadataFetchedAt, ec46.fetchedAt);
  assert.equal(result.providerIssuedAt, null);
  assert.equal(result.publicationEligible, false);
});
