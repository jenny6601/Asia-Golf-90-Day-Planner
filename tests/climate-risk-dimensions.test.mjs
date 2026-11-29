import test from "node:test";
import assert from "node:assert/strict";
import {buildClimateRiskDimensionAudit} from "../scripts/audit_asia_80_region_climate_risk_dimensions.mjs";
const COUNTS={JP:37,KR:6,CN:7,VN:6,TH:7,MY:8,SG:1,ID:8};
function fixture(){
 const regions=[];
 for(const [countryCode,count] of Object.entries(COUNTS))for(let i=0;i<count;i++)regions.push({
  countryCode,subregionId:countryCode+"-"+i,
  monthlyRecommendations:["2026-12","2027-01","2027-02"].map(month=>({month,recommendations:[1,2,3].map(rank=>({
   rank,startDate:month+"-01",endDate:month+"-05",planningScore:80,confidence:"中等",
   climateRiskFlags:rank===1?["very_high_historical_rain_risk"]:rank===2?["severe_daytime_cold_caution"]:[],
  }))}))
 });
 return {totalRegions:80,regions};
}
test("separates rain risk and daytime cold across all 720 recommendations",()=>{
 const r=buildClimateRiskDimensionAudit(fixture());
 assert.equal(r.totalWindows,720);
 assert.equal(r.totals.rainVeryHigh,240);
 assert.equal(r.totals.coldSevere,240);
 assert.equal(r.totals.noFlag,240);
 assert.equal(r.rows[0].rainRisk,"very_high");
 assert.equal(r.rows[1].daytimeTemperatureRisk,"severe_cold");
});
test("rejects incomplete regional coverage",()=>{
 const d=fixture();d.regions.pop();
 assert.throws(()=>buildClimateRiskDimensionAudit(d),/80 regions/);
});
