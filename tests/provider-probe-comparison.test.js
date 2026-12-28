import test from "node:test";
import assert from "node:assert/strict";
import { buildProviderProbeComparison } from "../assets/js/provider-probe-comparison.js";

test("compares six providers on overlapping dates without imputing missing data", () => {
  const probe = { scope: "unit", results: [{
    countryCode: "JP", subregionId: "JP-1", representativeCourseId: "course-1",
    providers: {
      weatherApi: { data: { retrievedAt: "2026-12-12T06:00:00Z", daily: [{ date: "2026-12-12", precipitationMm: 4, precipitationProbabilityPct: 70, temperatureMaxC: 20, temperatureMinC: 12 }] } },
      openWeather: { data: { retrievedAt: "2026-12-12T06:30:00Z", daily: [{ date: "2026-12-12", precipitationMm: 2, precipitationProbabilityPct: 60, temperatureMaxC: 21, temperatureMinC: 11 }] } },
      xweather: { data: { retrievedAt: "2026-12-12T06:40:00Z", hourly: Array.from({ length: 24 }, (_, hour) => ({ time: `2026-12-12T${String(hour).padStart(2, "0")}:00:00`, precipitationMm: 4 / 24, temperatureC: hour < 6 ? 12 : hour > 18 ? 20 : 17 })) } },
      wwo: { data: { retrievedAt: "2026-12-12T06:50:00Z", daily: [{ date: "2026-12-12", precipitationMm: 3, precipitationProbabilityPct: 70, temperatureMaxC: 21, temperatureMinC: 11 }] } }
    }
  }] };
  const snapshots = { "course-1": { generatedAt: "2026-12-12T06:00:00Z", sources: {
    visualCrossing: { retrievedAt: "2026-12-12T05:00:00Z", daily: [{ date: "2026-12-12", precipitation: 3, precipitationProbability: 65, high: 22, low: 10 }] },
    foreca: { retrievedAt: "2026-12-12T07:00:00Z", daily: [{ date: "2026-12-12", precipitation: 5, precipitationProbability: 80, high: 19, low: 13 }] }
  } } };
  const report = buildProviderProbeComparison(probe, snapshots);
  assert.equal(report.totals.regionsWithAllSixSources, 1);
  assert.equal(report.totals.daysWithAllSixSources, 1);
  assert.equal(report.regions[0].days[0].metrics.precipitationMm.spread, 3);
  assert.equal(report.regions[0].days[0].metrics.temperatureMaxC.spread, 3);
  assert.equal(report.regions[0].retrievalTimeSpreadHours, 2);
  assert.equal(report.regions[0].sourceRetrievedAt.visualCrossing, "2026-12-12T05:00:00Z");
});

test("aligns hourly sources into three-hour local precipitation windows", () => {
  const hourly = (prefix, rain, tempField) => [0, 1, 2].map((hour, index) => ({
    time: `2026-12-13T${String(hour + 9).padStart(2, "0")}:00:00`,
    [rain.field]: rain.values[index],
    [tempField]: 10 + hour
  }));
  const probe = { results: [{
    countryCode: "JP", subregionId: "JP-1", representativeCourseId: "course-3",
    providers: {
      weatherApi: { data: { hourly: hourly("wa", { field: "precipitationMm", values: [1, 2, 3] }, "temperatureC") } },
      openWeather: { data: { hourly: [{ time: "2026-12-13 09:00", precipitationMm: 6, temperatureC: 10 }] } }
    }
  }] };
  const snapshots = { "course-3": { sources: {
    visualCrossing: { hourly: hourly("vc", { field: "precipitation", values: [0.5, 1, 1.5] }, "temperature") },
    foreca: { threeHourly: [{ time: "2026-12-13T09:00+09:00", precipitation: 3, temperature: 10 }] }
  } } };
  const report = buildProviderProbeComparison(probe, snapshots);
  const interval = report.regions[0].threeHourIntervals.find(row => row.intervalStartLocal === "2026-12-13T09:00");
  assert.ok(interval);
  assert.equal(interval.sources.weatherApi.precipitationMm, 6);
  assert.equal(interval.sources.visualCrossing.precipitationMm, 3);
  assert.equal(interval.sources.openWeather.precipitationMm, 6);
  assert.equal(interval.sources.foreca.precipitationMm, 3);
  assert.equal(interval.metrics.precipitationMm.spread, 3);
  assert.equal(interval.metrics.temperatureAtIntervalStartC.sourceCount, 4);
});

test("keeps missing provider data null and reports incomplete coverage", () => {
  const probe = { results: [{
    countryCode: "SG", subregionId: "SG-1", representativeCourseId: "course-2",
    providers: { weatherApi: { data: { daily: [{ date: "2026-12-12", precipitationMm: 0 }] } } }
  }] };
  const report = buildProviderProbeComparison(probe, {});
  const day = report.regions[0].days[0];
  assert.equal(report.totals.regionsWithAllSixSources, 0);
  assert.equal(day.sources.openWeather, null);
  assert.equal(day.metrics.precipitationMm.sourceCount, 1);
  assert.equal(day.metrics.precipitationMm.spread, 0);
});

test("rejects malformed probe input", () => {
  assert.throws(() => buildProviderProbeComparison(null), /probe.results/);
});
