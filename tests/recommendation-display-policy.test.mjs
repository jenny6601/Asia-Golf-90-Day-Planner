import test from "node:test";
import assert from "node:assert/strict";
import { applyRecommendationDisplayPolicy } from "../scripts/apply_asia_80_region_recommendation_display_policy.mjs";

const counts={JP:37,KR:6,CN:7,VN:6,TH:7,MY:8,SG:1,ID:8};
function fixture(){
 const regions=[];
 for(const [countryCode,n] of Object.entries(counts)) for(let i=0;i<n;i++){
  regions.push({countryCode,subregionId:countryCode+"-"+i,monthlyRecommendations:["2026-12","2027-01","2027-02"].map((month,j)=>({
   month,qualityStatus:"compare_options",qualityCounts:{veryLowScore:0,lowScore:0,highRisk:0,limitedEvidence:0},
   recommendations:[1,2,3].map(rank=>({rank,startDate:month+"-01",planningScore:80-rank*5,
    qualityScoreBand:"higher",climateRiskLevel:"no_major_flag",confidence:"中等"}))
  }))});
 }
 return {totalRegions:80,monthlyRegionBuckets:240,totalRecommendations:720,
  qualityStatusCounts:{no_clear_window:0,caution:0,compare_options:240},regions};
}
test("retains all Top 3 and adds a policy for all 240 buckets",()=>{
 const result=applyRecommendationDisplayPolicy(fixture());
 assert.equal(result.regions.length,80);
 assert.equal(result.displayPolicy.recommendations,720);
 assert.equal(result.regions[0].monthlyRecommendations[0].recommendations.length,3);
 assert.equal(result.regions[0].monthlyRecommendations[0].displayPolicy.status,"comparison_only");
});
test("zero-score and very-low candidates are not highlighted as preferred",()=>{
 const data=fixture(),month=data.regions[0].monthlyRecommendations[0];
 month.recommendations[0].planningScore=0;
 month.recommendations[0].qualityScoreBand="very_low";
 const result=applyRecommendationDisplayPolicy(data);
 assert.equal(result.regions[0].monthlyRecommendations[0].recommendations[0].displayPolicy.status,"do_not_highlight_as_preferred");
 assert.equal(result.regions[0].monthlyRecommendations[0].recommendations.length,3);
});
test("high climate risk and limited evidence require conditional display",()=>{
 const data=fixture(),item=data.regions[0].monthlyRecommendations[0].recommendations[0];
 item.climateRiskLevel="high";item.confidence="有限";
 const result=applyRecommendationDisplayPolicy(data);
 const policy=result.regions[0].monthlyRecommendations[0].recommendations[0].displayPolicy;
 assert.equal(policy.status,"conditional_candidate");
 assert.ok(policy.reasons.includes("high_historical_climate_risk"));
 assert.ok(policy.reasons.includes("limited_forecast_evidence"));
});
test("no-clear-window month is never promoted but retains all candidates",()=>{
 const data=fixture(),month=data.regions[0].monthlyRecommendations[0];
 month.qualityStatus="no_clear_window";
 month.qualityCounts.veryLowScore=3;
 data.qualityStatusCounts={no_clear_window:1,caution:0,compare_options:239};
 const result=applyRecommendationDisplayPolicy(data);
 assert.equal(result.regions[0].monthlyRecommendations[0].displayPolicy.status,"do_not_promote_month");
 assert.equal(result.regions[0].monthlyRecommendations[0].recommendations.length,3);
});
