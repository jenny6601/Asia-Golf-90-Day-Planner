import test from "node:test";
import assert from "node:assert/strict";
import { assessSeasonalRequestContract } from "../assets/js/regional-provenance-binding.js";

const NOW = "2026-12-01T08:00:00.000Z";
const metadata = (model, init, modified, available, fetchedAt) => ({
  model, status: "available", fetchedAt,
  lastRunInitialisationTime: init,
  lastRunModificationTime: modified,
  lastRunAvailabilityTime: available
});
const ec46 = metadata("ecmwf_ec46", "2026-11-30T00:00:00.000Z",
  "2026-11-30T20:56:05.000Z", "2026-11-30T20:56:05.000Z", "2026-12-01T07:55:33.000Z");
const seas5 = metadata("ecmwf_seas5", "2026-11-01T00:00:00.000Z",
  "2026-11-05T13:05:06.000Z", "2026-11-05T13:05:06.000Z", "2026-12-01T07:55:33.000Z");
const make = (model, meta, payload, path) => assessSeasonalRequestContract({
  regionId: "JP-OKI-MAIN-NORTH",
  requestedModel: model,
  requestUrl: "https://seasonal-api.open-meteo.com/v1/seasonal?latitude=26.5&longitude=127.9&models=" + model,
  requestStartedAt: "2026-12-01T07:55:34.000Z",
  httpStatus: 200,
  fetchedAt: "2026-12-01T07:55:35.000Z",
  responsePayload: payload,
  metadata: meta,
  auditNow: NOW
});

test("EC46 documented response passes without undocumented model echo or issuedAt", () => {
  const result = make("ecmwf_ec46", ec46, {
    generationtime_ms: 2.1,
    weekly: {
      time: ["2026-12-07", "2026-12-14"],
      temperature_2m_anomaly: [0.4, 0.6],
      precipitation_anomaly: [4, 8]
    }
  });
  assert.equal(result.contractStatus, "request-and-model-cycle-verified", JSON.stringify(result.flags));
  assert.deepEqual(result.flags, []);
  assert.equal(result.response.responseModelEcho, null);
  assert.equal(result.response.providerIssuedAt, null);
  assert.equal(result.response.responseModelEchoRequiredByApiSchema, false);
  assert.equal(result.publicationEligible, false);
});

test("SEAS5 monthly request passes on its own metadata cycle", () => {
  const result = make("ecmwf_seas5", seas5, {
    monthly: {
      time: ["2027-01-01", "2027-02-01"],
      temperature_2m_anomaly: [0.3, -0.2],
      precipitation_anomaly: [5, -7]
    }
  });
  assert.equal(result.contractStatus, "request-and-model-cycle-verified");
  assert.equal(result.lane, "monthly");
  assert.equal(result.publicationEligible, false);
});

test("a request URL selecting the other model is rejected", () => {
  const result = assessSeasonalRequestContract({
    regionId: "JP-OKI-MAIN-NORTH", requestedModel: "ecmwf_ec46",
    requestUrl: "https://seasonal-api.open-meteo.com/v1/seasonal?models=ecmwf_seas5",
    requestStartedAt: "2026-12-01T07:55:34.000Z",
    fetchedAt: "2026-12-01T07:55:35.000Z", httpStatus: 200,
    responsePayload: { weekly: { time: ["2026-12-07"], precipitation_anomaly: [1] } },
    metadata: ec46, auditNow: NOW
  });
  assert.ok(result.flags.includes("request-model-parameter-mismatch"));
  assert.equal(result.contractStatus, "review-required");
});

test("explicit response model conflict is rejected, not silently overridden", () => {
  const result = make("ecmwf_ec46", ec46, {
    model: "ecmwf_seas5",
    weekly: { time: ["2026-12-07"], precipitation_anomaly: [1] }
  });
  assert.ok(result.flags.includes("explicit-response-model-mismatch"));
  assert.equal(result.contractStatus, "review-required");
});

test("wrong lane payload and missing numeric signals are rejected", () => {
  const result = make("ecmwf_ec46", ec46, {
    monthly: { time: ["2027-01-01"], precipitation_anomaly: [1] }
  });
  assert.ok(result.flags.includes("lane-time-axis-invalid"));
  assert.ok(result.flags.includes("lane-signal-fields-missing"));
});

test("stale or mismatched global metadata cannot certify the response", () => {
  const result = make("ecmwf_ec46", seas5, {
    weekly: { time: ["2026-12-07"], precipitation_anomaly: [1] }
  });
  assert.ok(result.flags.includes("global-metadata-model-mismatch"));
  assert.ok(result.flags.includes("global-model-cycle-not-fresh"));
});

test("response timestamps cannot be reversed or backdated", () => {
  const result = assessSeasonalRequestContract({
    regionId: "JP-OKI-MAIN-NORTH", requestedModel: "ecmwf_ec46",
    requestUrl: "https://seasonal-api.open-meteo.com/v1/seasonal?models=ecmwf_ec46",
    requestStartedAt: "2026-12-01T07:56:00.000Z",
    fetchedAt: "2026-12-01T07:55:00.000Z", httpStatus: 200,
    responsePayload: { weekly: { time: ["2026-12-07"], precipitation_anomaly: [1] } },
    metadata: ec46, auditNow: NOW
  });
  assert.ok(result.flags.includes("response-fetch-before-request-start"));
  assert.equal(result.contractStatus, "review-required");
});
