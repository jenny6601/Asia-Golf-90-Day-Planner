import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchModelMetadataWithRetry,
  fetchBothModelMetadata
} from "../assets/js/open-meteo-model-metadata.js";

const payload = {
  last_run_initialisation_time: 1796083200,
  last_run_modification_time: 1796158565,
  last_run_availability_time: 1796158565,
  temporal_resolution_seconds: 86400,
  update_interval_seconds: 86400
};
const ok = body => ({ ok: true, status: 200, json: async () => body });
const httpError = status => ({ ok: false, status, json: async () => ({}) });
const deterministic = {
  now: (() => { let i = 0; return () => new Date(Date.UTC(2026, 11, 1, 0, 0, i++)).toISOString(); })(),
  wait: async () => {},
  delaysMs: [1, 2]
};

test("first attempt success returns latest model metadata without retry", async () => {
  let calls = 0;
  const result = await fetchModelMetadataWithRetry("ecmwf_ec46", {
    ...deterministic,
    fetchImpl: async () => { calls++; return ok(payload); }
  });
  assert.equal(calls, 1);
  assert.equal(result.status, "available");
  assert.equal(result.attemptCount, 1);
  assert.equal(result.attempts[0].status, "success");
  assert.equal(result.updateIntervalSeconds, 86400);
  assert.equal(result.fallbackUsed, false);
});

test("first attempt failure followed by retry success returns only the successful current response", async () => {
  let calls = 0;
  const result = await fetchModelMetadataWithRetry("ecmwf_seas5", {
    ...deterministic,
    fetchImpl: async () => ++calls === 1 ? httpError(503) : ok(payload)
  });
  assert.equal(calls, 2);
  assert.equal(result.status, "available");
  assert.deepEqual(result.attempts.map(row => row.status), ["http-error", "success"]);
  assert.equal(result.attempts[0].httpStatus, 503);
  assert.equal(result.fallbackUsed, false);
});

test("all attempts failing returns unavailable with diagnostic details", async () => {
  let calls = 0;
  const result = await fetchModelMetadataWithRetry("ecmwf_ec46", {
    ...deterministic,
    fetchImpl: async () => { calls++; throw new Error("fetch failed"); }
  });
  assert.equal(calls, 3);
  assert.equal(result.status, "unavailable");
  assert.equal(result.attemptCount, 3);
  assert.ok(result.attempts.every(row => row.status === "network-error"));
  assert.ok(result.attempts.every(row => row.httpStatus === null));
  assert.equal(result.lastRunInitialisationTime, null);
  assert.equal(result.fallbackUsed, false);
});

test("retry count is hard-capped at three even if a larger value is requested", async () => {
  let calls = 0;
  const result = await fetchModelMetadataWithRetry("ecmwf_seas5", {
    ...deterministic,
    maxAttempts: 9,
    fetchImpl: async () => { calls++; return httpError(429); }
  });
  assert.equal(calls, 3);
  assert.equal(result.attemptCount, 3);
  assert.equal(result.status, "unavailable");
});

test("metadata failure never falls back to an older cached cycle", async () => {
  const result = await fetchModelMetadataWithRetry("ecmwf_ec46", {
    ...deterministic,
    fetchImpl: async () => httpError(502),
    cachedMetadata: { last_run_initialisation_time: 1793491200 }
  });
  assert.equal(result.status, "unavailable");
  assert.equal(result.lastRunInitialisationTime, null);
  assert.equal(result.lastRunModificationTime, null);
  assert.equal(result.fallbackUsed, false);
});

test("invalid JSON object shape is retried and ultimately held", async () => {
  let calls = 0;
  const result = await fetchModelMetadataWithRetry("ecmwf_ec46", {
    ...deterministic,
    fetchImpl: async () => { calls++; return ok(null); }
  });
  assert.equal(calls, 3);
  assert.equal(result.status, "unavailable");
  assert.ok(result.attempts.every(row => row.status === "invalid-response"));
});

test("both global model endpoints are queried independently", async () => {
  const urls = [];
  const result = await fetchBothModelMetadata({
    ...deterministic,
    fetchImpl: async url => { urls.push(url); return ok(payload); }
  });
  assert.equal(urls.length, 2);
  assert.ok(urls.some(url => url.includes("ecmwf_ec46")));
  assert.ok(urls.some(url => url.includes("ecmwf_seas5")));
  assert.equal(result.status, "available");
  assert.equal(result.fallbackUsed, false);
});
