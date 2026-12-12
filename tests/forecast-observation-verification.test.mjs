import test from "node:test";
import assert from "node:assert/strict";
import { buildForecastObservationVerification } from "../scripts/build-forecast-observation-verification.mjs";

test("pairs only future forecast dates with valid unflagged observations", () => {
  const snapshot = { records: [{
    countryCode: "JP", subregionId: "JP-OKI", scopeStatus: "included", asOfLocalDate: "2026-12-10",
    snapshot: {
      retrievedAt: "2026-12-10T02:00:00Z",
      geography: { asOfLocalDate: "2026-12-10" },
      forecast: { provider: "Open-Meteo Forecast API", daily: {
        time: ["2026-12-10", "2026-12-11", "2026-12-12"],
        fields: {
          precipitation_sum: [0, 2, 4],
          precipitation_probability_max: [10, 80, 90],
          temperature_2m_max: [20, 21, 22],
          temperature_2m_min: [10, 11, 12]
        }
      } }
    }
  }] };
  const observations = { results: [{
    subregionId: "JP-OKI", status: "downloaded-with-recent-observations",
    station: { stationId: "JA1", distanceKm: 10, qualityTier: "limited", approvalStatus: "not-approved-diagnostic-only" },
    observations: {
      "2026-12-10": { PRCP: { value: 0, valid: true }, TMAX: { value: 20, valid: true }, TMIN: { value: 10, valid: true } },
      "2026-12-11": { PRCP: { value: 3, valid: true }, TMAX: { value: 20, valid: true }, TMIN: { value: 12, valid: true } },
      "2026-12-12": { PRCP: { value: 0, valid: false, qflag: "X" }, TMAX: { value: 23, valid: true }, TMIN: { value: 11, valid: true } }
    }
  }] };
  const report = buildForecastObservationVerification([snapshot], observations);
  assert.equal(report.coverage.pairedRows, 2);
  assert.equal(report.pairs[0].targetDate, "2026-12-11");
  assert.equal(report.pairs[0].leadDays, 1);
  assert.equal(report.pairs[0].observed.precipitationMm, 3);
  assert.equal(report.pairs[1].observed.precipitationMm, null);
  assert.equal(report.pairs[1].validMetrics.precipitation, false);
  assert.equal(report.pairs[1].validMetrics.temperatureMax, true);
});

test("keeps station quality caveats and reports no pairs when observations are missing", () => {
  const snapshot = { records: [{
    countryCode: "SG", subregionId: "SG-1", scopeStatus: "included", asOfLocalDate: "2026-12-10",
    snapshot: { geography: { asOfLocalDate: "2026-12-10" }, forecast: { daily: {
      time: ["2026-12-11"], fields: { precipitation_sum: [1], precipitation_probability_max: [50], temperature_2m_max: [30], temperature_2m_min: [25] }
    } } }
  }] };
  const report = buildForecastObservationVerification([snapshot], { results: [{
    subregionId: "SG-1", status: "downloaded-no-recent-observations",
    station: { stationId: "SN1", distanceKm: 22, qualityTier: "limited", approvalStatus: "not-approved-diagnostic-only" },
    observations: {}
  }] });
  assert.equal(report.coverage.pairedRows, 0);
  assert.equal(report.coverage.regionsWithAtLeastOneForecastObservationPair, 0);
});

test("rejects malformed input", () => {
  assert.throws(() => buildForecastObservationVerification(null, null), /required/);
});
