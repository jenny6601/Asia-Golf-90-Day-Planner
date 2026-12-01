import test from "node:test";
import assert from "node:assert/strict";
import { assessSourceFreshness, comparePublicationOrder, assessPublicationCandidate } from "../assets/js/source-freshness-guard.js";

const base = {
  requestedModel: "ecmwf_ec46", expectedModel: "ecmwf_ec46",
  modelInitialisedAt: "2026-12-01T00:00:00Z",
  modelModifiedAt: "2026-12-01T06:00:00Z",
  fetchedAt: "2026-12-01T06:10:00Z",
  updateIntervalSeconds: 86400, graceSeconds: 43200,
  now: "2026-12-01T12:00:00Z"
};

test("fresh source inside update interval is publish eligible", () => {
  const result = assessSourceFreshness(base);
  assert.equal(result.status, "fresh");
  assert.equal(result.publishEligible, true);
  assert.deepEqual(result.flags, []);
});

test("source older than update interval plus grace is stale", () => {
  const result = assessSourceFreshness({ ...base, modelInitialisedAt: "2026-11-28T00:00:00Z", modelModifiedAt: "2026-11-29T00:00:00Z" });
  assert.equal(result.status, "stale");
  assert.equal(result.publishEligible, false);
});

test("missing issue or model timestamps cannot be silently treated as fresh", () => {
  const result = assessSourceFreshness({ ...base, modelInitialisedAt: null });
  assert.equal(result.status, "review-required");
  assert.equal(result.publishEligible, false);
  assert.ok(result.flags.includes("model-initialisation-time-missing-or-invalid"));
});

test("wrong requested model blocks publication", () => {
  const result = assessSourceFreshness({ ...base, requestedModel: "ecmwf_seas5" });
  assert.equal(result.publishEligible, false);
  assert.ok(result.flags.includes("requested-model-mismatch"));
});

test("fetch time cannot be earlier than source modification time", () => {
  const result = assessSourceFreshness({ ...base, fetchedAt: "2026-12-01T05:00:00Z" });
  assert.equal(result.publishEligible, false);
  assert.ok(result.flags.includes("model-modification-after-fetch"));
});

test("older model cycle is rejected even when fetched later", () => {
  const result = comparePublicationOrder(
    { modelInitialisedAt: "2026-12-01T00:00:00Z", modelModifiedAt: "2026-12-01T06:00:00Z" },
    { modelInitialisedAt: "2026-11-30T00:00:00Z", modelModifiedAt: "2026-12-01T07:00:00Z" }
  );
  assert.equal(result.decision, "reject");
  assert.equal(result.reason, "older-model-cycle");
});

test("older modification of the same model cycle is rejected", () => {
  const result = comparePublicationOrder(
    { modelInitialisedAt: "2026-12-01T00:00:00Z", modelModifiedAt: "2026-12-01T06:00:00Z" },
    { modelInitialisedAt: "2026-12-01T00:00:00Z", modelModifiedAt: "2026-12-01T05:00:00Z" }
  );
  assert.equal(result.decision, "reject");
  assert.equal(result.reason, "older-modification-same-cycle");
});

test("identical version retains current record", () => {
  const record = { modelInitialisedAt: "2026-12-01T00:00:00Z", modelModifiedAt: "2026-12-01T06:00:00Z" };
  assert.equal(comparePublicationOrder(record, record).decision, "retain-current");
});

test("missing incoming ordering evidence requires review", () => {
  const result = comparePublicationOrder({}, { modelInitialisedAt: null, modelModifiedAt: null });
  assert.equal(result.decision, "review-required");
  assert.equal(result.publishEligible, false);
});

test("stale source cannot be published even when its version order is newer", () => {
  const source = assessSourceFreshness({ ...base, modelInitialisedAt: "2026-11-27T00:00:00Z", modelModifiedAt: "2026-11-28T00:00:00Z" });
  const current = { modelInitialisedAt: "2026-11-30T00:00:00Z", modelModifiedAt: "2026-11-30T06:00:00Z" };
  const incoming = { modelInitialisedAt: "2026-12-01T00:00:00Z", modelModifiedAt: "2026-12-01T06:00:00Z" };
  const result = assessPublicationCandidate(source, current, incoming);
  assert.equal(result.decision, "hold");
  assert.equal(result.publishEligible, false);
});
