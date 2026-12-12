import test from "node:test";
import assert from "node:assert/strict";
import { buildProviderProbeComparison } from "../assets/js/provider-probe-comparison.js";

test("compares four providers on overlapping dates without imputing missing data", () => {
  const probe = { scope: "unit", results: [{
    countryCode: "JP", subregionId: "JP-1", representativeCourseId: "course-1",
    providers: {
      weatherApi: { data: { retrievedAt: "2026-12-12T06:00:00Z", daily: [{ date: "2026-12-12", precipitationMm: 4, precipitationProbabilityPct: 70, temperatureMaxC: 20, temperatureMinC: 12 }] } },
      openWeather: { data: { retrievedAt: "2026-12-12T06:30:00Z", daily: [{ date: "2026-12-12", precipitationMm: 2, precipitationProbabilityPct: 60, temperatureMaxC: 21, temperatureMinC: 11 }] } }
    }
  }] };
  const snapshots = { "course-1": { generatedAt: "2026-12-12T06:00:00Z", sources: {
    visualCrossing: { retrievedAt: "2026-12-12T05:00:00Z", daily: [{ date: "2026-12-12", precipitation: 3, precipitationProbability: 65, high: 22, low: 10 }] },
    foreca: { retrievedAt: "2026-12-12T07:00:00Z", daily: [{ date: "2026-12-12", precipitation: 5, precipitationProbability: 80, high: 19, low: 13 }] }
  } } };
  const report = buildProviderProbeComparison(probe, snapshots);
  assert.equal(report.totals.regionsWithAllFourSources, 1);
  assert.equal(report.totals.daysWithAllFourSources, 1);
  assert.equal(report.regions[0].days[0].metrics.precipitationMm.spread, 3);
  assert.equal(report.regions[0].days[0].metrics.temperatureMaxC.spread, 3);
  assert.equal(report.regions[0].retrievalTimeSpreadHours, 2);
  assert.equal(report.regions[0].sourceRetrievedAt.visualCrossing, "2026-12-12T05:00:00Z");
});

test("keeps missing provider data null and reports incomplete coverage", () => {
  const probe = { results: [{
    countryCode: "SG", subregionId: "SG-1", representativeCourseId: "course-2",
    providers: { weatherApi: { data: { daily: [{ date: "2026-12-12", precipitationMm: 0 }] } } }
  }] };
  const report = buildProviderProbeComparison(probe, {});
  const day = report.regions[0].days[0];
  assert.equal(report.totals.regionsWithAllFourSources, 0);
  assert.equal(day.sources.openWeather, null);
  assert.equal(day.metrics.precipitationMm.sourceCount, 1);
  assert.equal(day.metrics.precipitationMm.spread, 0);
});

test("rejects malformed probe input", () => {
  assert.throws(() => buildProviderProbeComparison(null), /probe.results/);
});
