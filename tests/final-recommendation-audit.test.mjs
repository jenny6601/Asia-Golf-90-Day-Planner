import test from "node:test";
import assert from "node:assert/strict";
import { auditFinalRecommendations } from "../scripts/audit_asia_80_region_final_recommendations.mjs";

const COUNTS={JP:37,KR:6,CN:7,VN:6,TH:7,MY:8,SG:1,ID:8};
function fixture(){
 const regions=[];
 for(const [countryCode,count] of Object.entries(COUNTS)){
  for(let i=0;i<count;i++){
   const subregionId=countryCode+"-"+i;
   regions.push({countryCode,subregionId,monthlyRecommendations:["2026-12","2027-01","2027-02"].map((month,mi)=>{
    const starts=[month+"-01",month+"-06",month+"-11"];
    return {month,qualityStatus:"compare_options",qualityCounts:{veryLowScore:0,lowScore:0,highRisk:0,limitedEvidence:0},
     recommendations:starts.map((startDate,j)=>{
      const date=new Date(startDate+"T12:00:00Z");date.setUTCDate(date.getUTCDate()+4);
      const endDate=date.toISOString().slice(0,10);
      const golfDates=[1,2,3].map(n=>{const d=new Date(startDate+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);});
      return {rank:j+1,startDate,endDate,golfDates,travelDays:5,nights:4,golfDays:3,planningScore:90-j*10,
       qualityScoreBand:"higher",climateRiskLevel:"no_major_flag",confidence:"中等"};
     })
    };
   })});
  }
 }
 return {totalRegions:80,monthlyRegionBuckets:240,totalRecommendations:720,qualityStatusCounts:{no_clear_window:0,caution:0,compare_options:240},regions};
}
test("audits all 80 regions, 240 buckets and 720 non-overlapping trips",()=>{
 const result=auditFinalRecommendations(fixture());
 assert.equal(result.valid,true);
 assert.equal(result.recommendations,720);
 assert.equal(result.monthlyCounts["2026-12"],80);
});
test("rejects overlapping five-day windows",()=>{
 const data=fixture();
 const second=data.regions[0].monthlyRecommendations[0].recommendations[1];
 second.startDate="2026-12-04";
 second.endDate="2026-12-08";
 second.golfDates=["2026-12-05","2026-12-06","2026-12-07"];
 assert.throws(()=>auditFinalRecommendations(data),/overlap/);
});
test("rejects a month whose quality status hides three high-risk choices",()=>{
 const data=fixture();
 const month=data.regions[0].monthlyRecommendations[0];
 month.recommendations.forEach(row=>row.climateRiskLevel="high");
 month.qualityCounts.highRisk=3;
 assert.throws(()=>auditFinalRecommendations(data),/Quality status mismatch/);
});
