import test from "node:test";
import assert from "node:assert/strict";
import { buildRecommendationQualityAudit } from "../scripts/audit_asia_80_region_recommendation_quality.mjs";

function fixture(){
 return {totalRegions:80,regions:Array.from({length:80},(_,i)=>({
  countryCode:["JP","KR","CN","VN","TH","MY","SG","ID"][i%8],
  subregionId:"R"+i,
  monthlyRecommendations:["2026-12","2027-01","2027-02"].map(month=>({
   month,
   recommendations:[1,2,3].map(rank=>({
    rank,startDate:"2026-12-01",endDate:"2026-12-05",
    planningScore:rank===1?0:rank===2?35:65,
    confidence:"中等",climateRiskLevel:rank===1?"high":"no_major_flag",
    climateRiskFlags:[]
   }))
  }))
 }))};
}
test("classifies 240 region-month buckets without deleting the Top 3",()=>{
 const audit=buildRecommendationQualityAudit(fixture());
 assert.equal(audit.monthlyRegionBuckets,240);
 assert.equal(audit.totalRecommendations,720);
 assert.equal(audit.monthlyRegions[0].qualityStatus,"caution");
 assert.equal(audit.monthlyRegions[0].recommendations.length,3);
});
test("marks a month with three zero-score options as no clear window",()=>{
 const data=fixture();
 data.regions[0].monthlyRecommendations[0].recommendations.forEach(x=>x.planningScore=0);
 const audit=buildRecommendationQualityAudit(data);
 assert.equal(audit.monthlyRegions[0].qualityStatus,"no_clear_window");
});
test("fails closed if any month lacks three candidates",()=>{
 const data=fixture();
 data.regions[0].monthlyRecommendations[0].recommendations.pop();
 assert.throws(()=>buildRecommendationQualityAudit(data),/exactly three/);
});
