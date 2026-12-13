import test from "node:test";
import assert from "node:assert/strict";
import { buildSixSourceDaylightEvaluation } from "../assets/js/six-source-daylight-evaluation.js";

const counts = { JP: 37, KR: 6, CN: 7, VN: 6, TH: 7, MY: 8, SG: 1, ID: 8 };
function fixtures() {
  const regions = Object.entries(counts).flatMap(([countryCode, count]) =>
    Array.from({ length: count }, (_, i) => ({
      countryCode, regionId: `${countryCode}-${i}`, timezone: "Asia/Tokyo",
      providers: {
        xweather: { status: "success", data: {
          retrievedAt: "2026-12-13T00:00:00Z", timezone: "Asia/Tokyo",
          hourly: [
            { time: "2026-12-13T09:00:00+09:00", precipitationMm: 0, precipitationProbabilityPct: 0, temperatureC: 20, feelsLikeC: 19, snowCm: 0 },
            { time: "2026-12-13T16:00:00+09:00", precipitationMm: 0, precipitationProbabilityPct: 0, temperatureC: 21, feelsLikeC: 20, snowCm: 0 }
          ]
        } },
        worldWeatherOnline: { status: "success", data: {
          retrievedAt: "2026-12-13T00:00:00Z", timezone: "Asia/Tokyo",
          hourly: [
            { time: "2026-12-13T09:00", precipitationMm: 0, precipitationProbabilityPct: 0, temperatureC: 20, feelsLikeC: 19, snowCm: null },
            { time: "2026-12-13T16:00", precipitationMm: 0, precipitationProbabilityPct: 0, temperatureC: 21, feelsLikeC: 20, snowCm: null }
          ],
          dailySummary: [{ date: "2026-12-13", totalSnowCm: 0 }]
        } }
      }
    }))
  );
  return Array.from({ length: 8 }, (_, index) => ({
    batch: index + 1, generatedAt: "2026-12-13T00:00:00Z",
    results: regions.slice(index * 10, (index + 1) * 10)
  }));
}

test("audits eight-country daylight coverage without treating retrieval as accuracy", () => {
  const report = buildSixSourceDaylightEvaluation(fixtures(), "2026-12-13T00:00:00Z");
  assert.equal(report.regionCount, 80);
  assert.equal(report.providers.xweather.successfulRegions, 80);
  assert.equal(report.providers.xweather.daylightRows, 80);
  assert.equal(report.providers.worldWeatherOnline.daylightRows, 80);
  assert.equal(report.providers.worldWeatherOnline.missingHourlySnowCm, 80);
  assert.equal(report.providers.worldWeatherOnline.dailySnowKnownDays, 80);
  assert.equal(report.accuracy.status, "not_evaluated");
});

test("rejects missing batches and incorrect country distribution", () => {
  assert.throws(() => buildSixSourceDaylightEvaluation(fixtures().slice(0, 7)), /exactly eight/);
  const data = fixtures();
  data[0].results[0].countryCode = "XX";
  assert.throws(() => buildSixSourceDaylightEvaluation(data), /unique regional representatives|Country coverage mismatch/);
});

test("rejects duplicate local daylight timestamps", () => {
  const data = fixtures();
  data[0].results[0].providers.xweather.data.hourly.push({
    time: "2026-12-13T09:00:00+09:00", precipitationMm: 0, precipitationProbabilityPct: 0,
    temperatureC: 20, feelsLikeC: 19, snowCm: 0
  });
  assert.throws(() => buildSixSourceDaylightEvaluation(data), /Duplicate local forecast hour/);
});
