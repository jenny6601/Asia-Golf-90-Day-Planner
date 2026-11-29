import test from "node:test";
import assert from "node:assert/strict";
import {buildScoreSaturationAudit} from "../scripts/audit_asia_80_region_top3_score_saturation.mjs";

function fixture(){
 const countries=["JP",...Array(36).fill("JP"),...Array(6).fill("KR"),...Array(7).fill("CN"),...Array(6).fill("VN"),...Array(7).fill("TH"),...Array(8).fill("MY"),"SG",...Array(8).fill("ID")];
 return {
  totalRegions:80,
  regions:Array.from({length:80},(_,i)=>{
   const monthlyRecommendations=["2026-12","2027-01","2027-02"].map((month,j)=>({
    month,
    recommendations:[1,2,3].map(rank=>({
     rank,
     planningScore:i===0&&j===0?0:40+rank,
     climateRiskLevel:"no_major_flag",
     confidence:"中等",
     startDate:"2026-12-01"
    }))
   }));
   return {countryCode:countries[i%8],subregionId:"R"+i,monthlyRecommendations};
  })
 };
}

test("audits all 80 regions, 240 buckets and 720 recommendations",()=>{
 const x=buildScoreSaturationAudit(fixture());
 assert.equal(x.valid,true);
 assert.equal(x.totals.regionMonthBuckets,240);
 assert.equal(x.totals.recommendations,720);
});

test("flags three zero-score candidates as saturated",()=>{
 const d=fixture();
 d.regions[0].monthlyRecommendations[0].recommendations.forEach(x=>x.planningScore=0);
 const x=buildScoreSaturationAudit(d);
 assert.equal(x.totals.allZeroBuckets,1);
 assert.ok(x.flaggedBuckets.some(x=>x.subregionId==="R0"&&x.month==="2026-12"));
});

test("fails closed on missing recommendation",()=>{
 const d=fixture();
 d.regions[0].monthlyRecommendations[0].recommendations.pop();
 assert.throws(()=>buildScoreSaturationAudit(d),/three recommendations/);
});
