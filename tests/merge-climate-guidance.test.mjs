import test from "node:test";
import assert from "node:assert/strict";
import { mergeClimateGuidance } from "../scripts/merge_asia_80_region_climate_guidance.mjs";

const recommendations = {
  schemaVersion: 2,
  totalRegions: 80,
  regions: [{
    countryCode: "JP", subregionId: "JP-TEST",
    monthlyRecommendations: [{
      month: "2027-01",
      recommendations: [{
        rank: 1, startDate: "2027-01-01", endDate: "2027-01-05",
        golfDates: ["2027-01-02","2027-01-03","2027-01-04"]
      }]
    }]
  }]
};
const audit = {
  schemaVersion: 2,
  audit: "ERA5_1991_2020_RECOMMENDATION_CLIMATE_PLAUSIBILITY",
  totalRegions: 80, monthlyRegionBuckets: 1, totalWindows: 1,
  monthlyStatusCounts: {all_recommendations_flagged:1},
  monthlyRegions: [{
    countryCode: "JP", subregionId: "JP-TEST", departureMonth: "2027-01",
    reviewStatus: "all_recommendations_flagged",
    reviewLabelZh: "三個推薦時段均有氣候風險",
    userGuidanceZh: "建議比較其他月份",
    recommendations: [{rank:1,startDate:"2027-01-01",flags:["daytime_cold_caution"]}]
  }]
};

test("joins monthly climate guidance and per-window risk flags without changing rank", () => {
  const merged = mergeClimateGuidance(recommendations, audit);
  const month = merged.regions[0].monthlyRecommendations[0];
  assert.equal(month.recommendations[0].rank, 1);
  assert.equal(month.climateReviewStatus, "all_recommendations_flagged");
  assert.deepEqual(month.recommendations[0].climateRiskFlags, ["daytime_cold_caution"]);
  assert.equal(month.recommendations[0].climateRiskLevel, "caution");
});
test("fails closed when a region-month climate audit is missing", () => {
  assert.throws(() => mergeClimateGuidance(recommendations, {...audit, monthlyRegions: []}), /Missing climate guidance/);
});
