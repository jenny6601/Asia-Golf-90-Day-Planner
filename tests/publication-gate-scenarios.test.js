import test from "node:test";
import assert from "node:assert/strict";
import {
  assessSourceFreshness,
  comparePublicationOrder,
  assessPublicationCandidate
} from "../assets/js/source-freshness-guard.js";

const NOW = "2026-12-02T12:00:00Z";
const modelCases = [
  {
    name: "EC46 daily operational cycle",
    model: "ecmwf_ec46",
    interval: 86400,
    grace: 43200,
    fresh: {
      modelInitialisedAt: "2026-12-01T00:00:00Z",
      modelModifiedAt: "2026-12-01T12:00:00Z",
      fetchedAt: "2026-12-01T12:10:00Z"
    },
    stale: {
      modelInitialisedAt: "2026-11-29T00:00:00Z",
      modelModifiedAt: "2026-11-30T00:00:00Z",
      fetchedAt: "2026-11-30T00:10:00Z"
    }
  },
  {
    name: "SEAS5 monthly operational cycle",
    model: "ecmwf_seas5",
    interval: 2678400,
    grace: 604800,
    fresh: {
      modelInitialisedAt: "2026-11-01T00:00:00Z",
      modelModifiedAt: "2026-11-05T12:00:00Z",
      fetchedAt: "2026-11-05T12:10:00Z"
    },
    stale: {
      modelInitialisedAt: "2026-10-01T00:00:00Z",
      modelModifiedAt: "2026-10-15T00:00:00Z",
      fetchedAt: "2026-10-15T00:10:00Z"
    }
  }
];

for (const scenario of modelCases) {
  test(scenario.name + ": fresh cycle passes its own cadence", () => {
    const result = assessSourceFreshness({
      requestedModel: scenario.model, expectedModel: scenario.model,
      ...scenario.fresh, updateIntervalSeconds: scenario.interval,
      graceSeconds: scenario.grace, now: NOW
    });
    assert.equal(result.status, "fresh");
    assert.equal(result.publishEligible, true);
  });

  test(scenario.name + ": expired cycle is held", () => {
    const result = assessSourceFreshness({
      requestedModel: scenario.model, expectedModel: scenario.model,
      ...scenario.stale, updateIntervalSeconds: scenario.interval,
      graceSeconds: scenario.grace, now: NOW
    });
    assert.equal(result.status, "stale");
    assert.equal(result.publishEligible, false);
  });
}

test("newer EC46 cycle cannot be replaced by a late-arriving older cycle", () => {
  const result = comparePublicationOrder(
    { modelInitialisedAt: "2026-12-02T00:00:00Z", modelModifiedAt: "2026-12-02T08:00:00Z" },
    { modelInitialisedAt: "2026-12-01T00:00:00Z", modelModifiedAt: "2026-12-02T09:00:00Z" }
  );
  assert.equal(result.decision, "reject");
  assert.equal(result.reason, "older-model-cycle");
});

test("newer SEAS5 monthly cycle can replace the older monthly cycle", () => {
  const result = comparePublicationOrder(
    { modelInitialisedAt: "2026-10-01T00:00:00Z", modelModifiedAt: "2026-10-05T12:00:00Z" },
    { modelInitialisedAt: "2026-11-01T00:00:00Z", modelModifiedAt: "2026-11-05T12:00:00Z" }
  );
  assert.equal(result.decision, "publish");
  assert.equal(result.publishEligible, true);
});

test("EC46 and SEAS5 ordering are evaluated independently, not cross-compared", () => {
  const ec46 = comparePublicationOrder(
    { modelInitialisedAt: "2026-12-01T00:00:00Z", modelModifiedAt: "2026-12-01T12:00:00Z" },
    { modelInitialisedAt: "2026-12-02T00:00:00Z", modelModifiedAt: "2026-12-02T08:00:00Z" }
  );
  const seas5 = comparePublicationOrder(
    { modelInitialisedAt: "2026-11-01T00:00:00Z", modelModifiedAt: "2026-11-05T12:00:00Z" },
    { modelInitialisedAt: "2026-11-01T00:00:00Z", modelModifiedAt: "2026-11-05T12:00:00Z" }
  );
  assert.equal(ec46.decision, "publish");
  assert.equal(seas5.decision, "retain-current");
});

test("missing model modification time is review-only, never publication eligible", () => {
  const result = assessSourceFreshness({
    requestedModel: "ecmwf_seas5", expectedModel: "ecmwf_seas5",
    modelInitialisedAt: "2026-11-01T00:00:00Z",
    modelModifiedAt: null, fetchedAt: "2026-11-05T12:10:00Z",
    updateIntervalSeconds: 2678400, graceSeconds: 604800, now: NOW
  });
  assert.equal(result.status, "review-required");
  assert.equal(result.publishEligible, false);
});

test("a fresh source still cannot overwrite a newer published model version", () => {
  const source = assessSourceFreshness({
    requestedModel: "ecmwf_ec46", expectedModel: "ecmwf_ec46",
    modelInitialisedAt: "2026-12-01T00:00:00Z",
    modelModifiedAt: "2026-12-01T12:00:00Z",
    fetchedAt: "2026-12-01T12:10:00Z",
    updateIntervalSeconds: 86400, graceSeconds: 43200, now: NOW
  });
  const result = assessPublicationCandidate(
    source,
    { modelInitialisedAt: "2026-12-02T00:00:00Z", modelModifiedAt: "2026-12-02T08:00:00Z" },
    { modelInitialisedAt: "2026-12-01T00:00:00Z", modelModifiedAt: "2026-12-01T12:00:00Z" }
  );
  assert.equal(result.decision, "reject");
  assert.equal(result.publishEligible, false);
});

test("source modified after retrieval is held for review", () => {
  const result = assessSourceFreshness({
    requestedModel: "ecmwf_seas5", expectedModel: "ecmwf_seas5",
    modelInitialisedAt: "2026-11-01T00:00:00Z",
    modelModifiedAt: "2026-11-06T12:00:00Z",
    fetchedAt: "2026-11-05T12:10:00Z",
    updateIntervalSeconds: 2678400, graceSeconds: 604800, now: NOW
  });
  assert.equal(result.status, "review-required");
  assert.ok(result.flags.includes("model-modification-after-fetch"));
});
