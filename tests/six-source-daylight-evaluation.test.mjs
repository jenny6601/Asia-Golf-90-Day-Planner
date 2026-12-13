import test from "node:test";
import assert from "node:assert/strict";
import { buildSixSourceDaylightEvaluation } from "../assets/js/six-source-daylight-evaluation.js";

const counts = { JP: 37, KR: 6, CN: 7, VN: 6, TH: 7, MY: 8, SG: 1, ID: 8 };
function fixtures() {
  const regions = Object.entries(counts).flatMap(([countryCode, count]) =>
    Array.from({ length: count }, (_, i) => ({
      countryCode, regionId: `${countryCode}-${i}`, representativeCourseId: `${countryCode}-${i}`, timezone: "Asia/Tokyo",
      providers: {
        xweather: { status: "success", data: { retrievedAt: "2026-12-13T00:00:00Z", timezone: "Asia/Tokyo", hourly: [{ time: "2026-12-13T09:00:00+09:00", precipitationMm: 0, precipitationProbabilityPct: 0, temperatureC: 20, feelsLikeC: 19, snowCm: 0 }] } },
        worldWeatherOnline: { status: "success", data: { retrievedAt: "2026-12-13T00:00:00Z", timezone: "Asia/Tokyo", hourly: [{ time: "2026-12-13T09:00", precipitationMm: 0, precipitationProbabilityPct: 0, temperatureC: 20, feelsLikeC: 19, snowCm: null }], dailySummary: [{ date: "2026-12-13", totalSnowCm: 0 }] } }
      }
    }))
  );
  const newBatches = Array.from({ length: 8 }, (_, index) => ({ batch: index + 1, results: regions.slice(index * 10, (index + 1) * 10) }));
  const legacyBatches = Array.from({ length: 8 }, (_, index) => ({
    batch: index + 1,
    results: regions.slice(index * 10, (index + 1) * 10).map(item => ({
      regionId: item.regionId,
      providers: {
        weatherApi: { status: "success", data: { retrievedAt: "2026-12-13T00:00:00Z", timezone: "Asia/Tokyo", hourly: [{ time: "2026-12-13 09:00", precipitationMm: 0, precipitationProbabilityPct: 0, temperatureC: 20, feelsLikeC: 19 }] } },
        openWeather: { status: "success", data: { retrievedAt: "2026-12-13T00:00:00Z", timezone: "Asia/Tokyo", hourly: [{ time: "2026-12-13 09:00", precipitationMm: 0, precipitationProbabilityPct: 0, temperatureC: 20, feelsLikeC: 19 }] } }
      }
    }))
  }));
  const courseSnapshots = Object.fromEntries(regions.map(item => [item.regionId, { sources: {
    visualCrossing: { retrievedAt: "2026-12-13T00:00:00Z", timezone: "Asia/Tokyo", hourly: [{ time: "2026-12-13T09:00:00", precipitation: 0, precipitationProbability: 0, temperature: 20, feelsLike: 19 }] },
    foreca: { retrievedAt: "2026-12-13T00:00:00Z", timezone: "Asia/Tokyo", hourly: [{ time: "2026-12-13T09:00+09:00", precipitation: 0, precipitationProbability: 0, temperature: 20, feelsLike: 19 }] }
  } }]));
  return { newBatches, legacyBatches, courseSnapshots };
}

test("audits all six providers across the same 80 regions without claiming forecast accuracy", () => {
  const { newBatches, legacyBatches, courseSnapshots } = fixtures();
  const report = buildSixSourceDaylightEvaluation(newBatches, "2026-12-13T00:00:00Z", { legacyBatches, courseSnapshots });
  assert.equal(report.regionCount, 80);
  for (const id of ["visualCrossing", "foreca", "weatherApi", "openWeather", "xweather", "worldWeatherOnline"]) {
    assert.equal(report.providers[id].successfulRegions, 80);
    assert.equal(report.providers[id].daylightRows, 80);
  }
  assert.equal(report.providers.worldWeatherOnline.snowApplicableRegions, 43);
  assert.equal(report.providers.worldWeatherOnline.dailySnowSummaryDays, 43);
  assert.equal(report.providers.worldWeatherOnline.dailySnowKnownDays, 43);
  assert.equal(report.providers.xweather.snowApplicableRegions, 43);
  assert.equal(report.accuracy.status, "not_evaluated");
});

test("rejects missing batches and incorrect country distribution", () => {
  const f = fixtures();
  assert.throws(() => buildSixSourceDaylightEvaluation(f.newBatches.slice(0, 7), "x", f), /exactly eight/);
  f.newBatches[0].results[0].countryCode = "XX";
  assert.throws(() => buildSixSourceDaylightEvaluation(f.newBatches, "x", f), /Country coverage mismatch/);
});

test("rejects duplicate local daylight timestamps", () => {
  const f = fixtures();
  f.newBatches[0].results[0].providers.xweather.data.hourly.push({ time: "2026-12-13T09:00:00+09:00", precipitationMm: 0, precipitationProbabilityPct: 0, temperatureC: 20, feelsLikeC: 19, snowCm: 0 });
  assert.throws(() => buildSixSourceDaylightEvaluation(f.newBatches, "x", f), /Duplicate local forecast hour/);
});


test("snow coverage is evaluated only in Japan and Korea", () => {
  const f = fixtures();
  const jp = f.newBatches[0].results.find(x => x.countryCode === "JP");
  const cn = f.newBatches[4].results.find(x => x.countryCode === "CN");
  jp.providers.xweather.data.hourly[0].snowCm = null;
  cn.providers.xweather.data.hourly[0].snowCm = null;
  jp.providers.worldWeatherOnline.data.dailySummary[0].totalSnowCm = null;
  cn.providers.worldWeatherOnline.data.dailySummary[0].totalSnowCm = null;
  const report = buildSixSourceDaylightEvaluation(f.newBatches, "2026-12-13T00:00:00Z", {
    legacyBatches: f.legacyBatches, courseSnapshots: f.courseSnapshots
  });
  assert.equal(report.providers.xweather.missingHourlySnowCm, 1);
  assert.equal(report.providers.worldWeatherOnline.dailySnowSummaryDays, 43);
  assert.equal(report.providers.worldWeatherOnline.dailySnowKnownDays, 42);
  assert.equal(report.providers.worldWeatherOnline.dailySnowPositiveDays, 0);
});
