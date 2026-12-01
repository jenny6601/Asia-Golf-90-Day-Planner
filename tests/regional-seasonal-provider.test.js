import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  fetchRegionalSeasonalEvidence,
  fetchRegionalSeasonalBatch
} from "../assets/js/regional-seasonal-provider.js";

const registry = JSON.parse(readFileSync(
  new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"
));
const regions = registry.countries.flatMap(country =>
  country.subregions.map(region => ({ ...region, countryCode: country.countryCode }))
);
const payload = {
  model: "ecmwf_seasonal_seamless",
  timezone: "Asia/Tokyo",
  weekly_units: { temperature_2m_anomaly: "°C", precipitation_anomaly: "mm" },
  monthly_units: { temperature_2m_anomaly: "°C", precipitation_anomaly: "mm" },
  weekly: {
    time: ["2026-12-07", "2026-12-14"],
    temperature_2m_anomaly: [0.4, 0.6],
    precipitation_anomaly: [4, 8],
    precipitation_efi: [0.2, 0.6]
  },
  monthly: {
    time: ["2027-01-01", "2027-02-01"],
    temperature_2m_anomaly: [0.3, -0.2],
    precipitation_anomaly: [5, -7]
  }
};

test("regional seasonal adapter validates and normalizes one approved subregion", async () => {
  const region = regions.find(row => row.id === "JP-OKI-MAIN-NORTH");
  const result = await fetchRegionalSeasonalEvidence(region, async url => {
    const model = new URL(url).searchParams.get("models");
    return { ok: true, json: async () => model === "ecmwf_ec46"
      ? { ...payload, model, monthly: undefined }
      : { ...payload, model, weekly: undefined } };
  });
  assert.equal(result.region.id, "JP-OKI-MAIN-NORTH");
  assert.equal(result.status, "complete");
  assert.equal(result.weeklySignals.length, 2);
  assert.equal(result.monthlySignals.length, 2);
  assert.equal(result.weeklySignals[0].validTo, "2026-12-13");
  assert.equal(result.weeklySignals[0].modelFamily, "ECMWF-EC46");
  assert.equal(result.modelId.weekly, "ecmwf_ec46");
  assert.equal(result.monthlySignals[0].modelFamily, "ECMWF-SEAS5");
  assert.equal(result.modelId.monthly, "ecmwf_seas5");
  assert.equal(result.activation.productionEnabled, false);
});

test("80-region batch covers all eight countries with a bounded four-request concurrency", async () => {
  assert.equal(regions.length, 80);
  const countryCounts = Object.fromEntries(registry.countries.map(country =>
    [country.countryCode, country.subregions.length]
  ));
  assert.deepEqual(countryCounts, { JP: 37, KR: 6, CN: 7, VN: 6, TH: 7, MY: 8, SG: 1, ID: 8 });

  let active = 0;
  let maxActive = 0;
  let calls = 0;
  const mock = async url => {
    calls++;
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise(resolve => setTimeout(resolve, 2));
    active--;
    const model = new URL(url).searchParams.get("models");
    return { ok: true, json: async () => model === "ecmwf_ec46"
      ? { ...payload, model, monthly: undefined }
      : { ...payload, model, weekly: undefined } };
  };
  const result = await fetchRegionalSeasonalBatch(regions, { fetchImpl: mock, concurrency: 4 });
  assert.equal(calls, 160);
  assert.equal(maxActive, 8);
  assert.equal(result.requestedRegions, 80);
  assert.equal(result.status, "complete");
  assert.equal(result.counts.complete, 80);
  assert.equal(result.results.length, 80);
  assert.equal(result.results.reduce((sum, row) => sum + row.weeklySignals.length, 0), 160);
  assert.equal(result.results.reduce((sum, row) => sum + row.monthlySignals.length, 0), 160);
  assert.equal(result.results[0].modelId.weekly, "ecmwf_ec46");
  assert.equal(result.results[0].modelId.monthly, "ecmwf_seas5");
});

test("regional batch isolates provider failures and keeps failed region evidence unavailable", async () => {
  const selected = [regions.find(row => row.id === "JP-OKI-MAIN-NORTH"),
    regions.find(row => row.countryCode === "KR")];
  const mock = async url => {
    if (new URL(url).searchParams.get("latitude") === String(selected[1].candidateCoordinates.latitude)) {
      return { ok: false, status: 503 };
    }
    const model = new URL(url).searchParams.get("models");
    return { ok: true, json: async () => model === "ecmwf_ec46"
      ? { ...payload, model, monthly: undefined }
      : { ...payload, model, weekly: undefined } };
  };
  const result = await fetchRegionalSeasonalBatch(selected, { fetchImpl: mock, concurrency: 2 });
  assert.equal(result.status, "partial");
  assert.equal(result.counts.complete, 1);
  assert.equal(result.counts.unavailable, 1);
  assert.equal(result.results[1].weeklySignals.length, 0);
  assert.equal(result.results[1].monthlySignals.length, 0);
  assert.match(result.results[1].quality.reason, /HTTP 503/);
});

test("regional provider rejects unapproved coordinates and duplicate region IDs before network calls", async () => {
  let calls = 0;
  const mock = async () => { calls++; return { ok: true, json: async () => payload }; };
  const region = regions[0];
  await assert.rejects(fetchRegionalSeasonalEvidence({
    ...region, regionalClimateEligible: false
  }, mock), /approved regional climate representative point/);
  await assert.rejects(fetchRegionalSeasonalBatch([region, region], {
    fetchImpl: mock
  }), /duplicate region IDs/);
  assert.equal(calls, 0);
});
