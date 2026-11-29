import test from "node:test";
import assert from "node:assert/strict";
import { buildRecommendationClimateAudit } from "../scripts/audit_asia_80_region_recommendation_climate.mjs";

const source = {
  expectedRegions: 80, successfulRegions: 80, failedRegions: 0,
  regions: [{
    subregionId: "JP-COLD",
    historicalDays: [
      { date: "2027-01-01", rainFrequency: 30, rainMean: 1, highMean: 2, lowMean: -5 },
      { date: "2027-01-02", rainFrequency: 30, rainMean: 1, highMean: 3, lowMean: -4 },
      { date: "2027-01-03", rainFrequency: 30, rainMean: 1, highMean: 4, lowMean: -3 }
    ]
  }]
};
const recommendations = {
  totalRegions: 80,
  regions: [{
    countryCode: "JP", subregionId: "JP-COLD",
    monthlyRecommendations: [{
      month: "2027-01",
      recommendations: [{
        rank: 1, startDate: "2026-12-31", endDate: "2027-01-04",
        golfDates: ["2027-01-01", "2027-01-02", "2027-01-03"],
        confidence: "有限", planningScore: 70
      }]
    }]
  }]
};

test("flags cold windows without changing or suppressing recommendations", () => {
  const report = buildRecommendationClimateAudit(source, recommendations);
  assert.equal(report.totalWindows, 1);
  assert.equal(report.cautionWindows, 1);
  assert.ok(report.rows[0].flags.includes("severe_daytime_cold_caution"));
  assert.equal(report.rows[0].historicalCoverageDays, 3);
  assert.equal(report.monthlyRegionBuckets, 1);
  assert.equal(report.monthlyRegions[0].reviewStatus, "all_recommendations_flagged");
  assert.equal(report.monthlyRegions[0].reviewLabelZh, "三個推薦時段均有氣候風險");
  assert.ok(report.monthlyRegions[0].userGuidanceZh.includes("其他月份"));
});
test("flags very wet tropical climate using both frequency and rainfall amount", () => {
  const wetSource = structuredClone(source);
  wetSource.regions[0].historicalDays.forEach(day => {
    day.rainFrequency = 90; day.rainMean = 10; day.highMean = 29; day.lowMean = 23;
  });
  const report = buildRecommendationClimateAudit(wetSource, recommendations);
  assert.ok(report.rows[0].flags.includes("very_high_historical_rain_risk"));
});

test("overnight low alone does not flag daytime golf cold risk", () => {
  const mildDay = structuredClone(source);
  mildDay.regions[0].historicalDays.forEach(day => { day.highMean = 12; day.lowMean = -5; });
  const report = buildRecommendationClimateAudit(mildDay, recommendations);
  assert.equal(report.rows[0].flags.some(flag => flag.includes("daytime_cold")), false);
  assert.equal(report.rows[0].historicalMeanLowC, -5);
});
