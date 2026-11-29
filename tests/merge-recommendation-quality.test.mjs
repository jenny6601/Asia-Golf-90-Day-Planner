import test from "node:test";
import assert from "node:assert/strict";
import { mergeRecommendationQuality } from "../scripts/merge_asia_80_region_recommendation_quality.mjs";

function fixtures(){
 const regions=Array.from({length:80},(_,i)=>({
  countryCode:["JP","KR","CN","VN","TH","MY","SG","ID"][i%8],
  subregionId:"R"+i,
  monthlyRecommendations:["2026-12","2027-01","2027-02"].map(month=>({
   month,qualityStatus:undefined,
   recommendations:[1,2,3].map(rank=>({rank,startDate:month+"-0"+rank,climateRiskLevel:"no_major_flag"}))
  }))
 }));
 const merged={totalRegions:80,monthlyRegionBuckets:240,totalRecommendations:720,regions};
 const monthlyRegions=regions.flatMap(r=>r.monthlyRecommendations.map(m=>({
  countryCode:r.countryCode,subregionId:r.subregionId,departureMonth:m.month,
  qualityStatus:"caution",qualityLabelZh:"有條件的候選時段",
  userGuidanceZh:"請審慎比較",
  veryLowScoreCount:1,lowScoreCount:0,highRiskCount:0,limitedEvidenceCount:0,
  recommendations:m.recommendations.map(x=>({rank:x.rank,startDate:x.startDate,scoreBand:"very_low",scoreLabelZh:"極低分"}))
 })));
 const quality={totalRegions:80,monthlyRegionBuckets:240,totalRecommendations:720,schemaVersion:1,audit:"QUALITY",thresholds:{},statusCounts:{caution:240},scoreBandCounts:{very_low:720},byCountry:{},monthlyRegions};
 return {merged,quality};
}
test("joins quality labels to all 240 buckets and 720 recommendations",()=>{
 const {merged,quality}=fixtures();
 const result=mergeRecommendationQuality(merged,quality);
 assert.equal(result.regions.length,80);
 assert.equal(result.monthlyRegionBuckets,240);
 assert.equal(result.totalRecommendations,720);
 assert.equal(result.regions[0].monthlyRecommendations[0].qualityStatus,"caution");
 assert.equal(result.regions[0].monthlyRecommendations[0].recommendations[0].qualityScoreBand,"very_low");
});
test("fails closed on missing quality rows",()=>{
 const {merged,quality}=fixtures();quality.monthlyRegions.pop();
 assert.throws(()=>mergeRecommendationQuality(merged,quality),/bucket join mismatch|Missing quality bucket/);
});
