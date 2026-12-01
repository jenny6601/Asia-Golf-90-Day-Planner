import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fetchRegionalSeasonalEvidence } from "../assets/js/regional-seasonal-provider.js";

const registry = JSON.parse(readFileSync(new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"));
const region = registry.countries.flatMap(country => country.subregions.map(row => ({ ...row, countryCode: country.countryCode })))
  .find(row => row.id === "JP-OKI-MAIN-NORTH");
const now = Date.now();
const iso = ms => new Date(ms).toISOString();
const metadataSnapshot = {
  ec46: {
    model: "ecmwf_ec46", status: "available", fetchedAt: iso(now - 5000),
    lastRunInitialisationTime: iso(now - 86400000),
    lastRunModificationTime: iso(now - 3600000),
    lastRunAvailabilityTime: iso(now - 3500000)
  },
  seas5: {
    model: "ecmwf_seas5", status: "available", fetchedAt: iso(now - 5000),
    lastRunInitialisationTime: iso(now - 30 * 86400000),
    lastRunModificationTime: iso(now - 5 * 86400000),
    lastRunAvailabilityTime: iso(now - 5 * 86400000)
  }
};
const weekly = {
  time: ["2026-12-07", "2026-12-14"],
  temperature_2m_anomaly: [0.4, 0.6],
  precipitation_anomaly: [4, 8],
  precipitation_efi: [0.2, 0.6]
};
const monthly = {
  time: ["2027-01-01", "2027-02-01"],
  temperature_2m_anomaly: [0.3, -0.2],
  precipitation_anomaly: [5, -7]
};

test("real adapter records request URL, HTTP status and model-cycle contract for both lanes", async () => {
  const result = await fetchRegionalSeasonalEvidence(region, async url => {
    const model = new URL(url).searchParams.get("models");
    return {
      ok: true, status: 200,
      json: async () => model === "ecmwf_ec46"
        ? { generationtime_ms: 1.4, weekly, weekly_units: { temperature_2m_anomaly: "°C" } }
        : { generationtime_ms: 1.2, monthly, monthly_units: { temperature_2m_anomaly: "°C" } }
    };
  }, metadataSnapshot);

  for (const lane of ["weekly", "monthly"]) {
    const evidence = result.sourceEvidence[lane];
    assert.equal(evidence.httpStatus, 200);
    assert.ok(evidence.requestUrl.includes("models=" + evidence.requestedModel));
    assert.equal(evidence.contractAudit.contractStatus, "request-and-model-cycle-verified");
    assert.deepEqual(evidence.contractAudit.flags, []);
    assert.equal(evidence.contractAudit.response.responseModelEcho, null);
    assert.equal(evidence.contractAudit.response.providerIssuedAt, null);
    assert.equal(evidence.contractAudit.publicationEligible, false);
  }
});
