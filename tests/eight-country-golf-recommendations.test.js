import test from "node:test";
import assert from "node:assert/strict";
import { buildEightCountryGolfRecommendations } from "../assets/js/eight-country-golf-recommendations.js";

const counts={JP:37,KR:6,CN:7,VN:6,TH:7,MY:8,SG:1,ID:8};
function makeRegion(code,index){
 const today="2026-11-28";
 const start=new Date(today+"T12:00:00Z");
 const dates=[];
 for(let i=16;i<90;i++){const d=new Date(start);d.setUTCDate(d.getUTCDate()+i);dates.push(d.toISOString().slice(0,10));}
 const historical=dates.map(date=>({date,rainFrequencyPct:20+(index%4)*3,meanDailyRainMm:1+(index%3)*0.3}));
 const periods=[
  {startDate:dates[0],endDate:dates[28],periodType:"weekly",modelFamily:"ECMWF EC46",tendency:"偏乾訊號",historical:{rainFrequencyPct:20+(index%4)*3,meanDailyRainMm:1.2}},
  {startDate:dates[29],endDate:dates[73],periodType:"monthly",modelFamily:"ECMWF SEAS5",tendency:"偏乾訊號",historical:{rainFrequencyPct:24,meanDailyRainMm:1.5}}
 ];
 return {countryCode:code,subregionId:code+"-"+index,today,outlook:{periods},dailySignals:[
  {date:dates[27],leadDay:44,available:true,model:"ECMWF EC46",fields:{precipitation_sum:0.2}},
  {date:dates[28],leadDay:45,available:true,model:"ECMWF EC46",fields:{precipitation_sum:0.1}}
 ]};
}
function fixture(){return Object.entries(counts).flatMap(([code,count])=>Array.from({length:count},(_,i)=>makeRegion(code,i)));}
test("ranks all 80 regions and creates country/global shortlists",()=>{
 const result=buildEightCountryGolfRecommendations(fixture());
 assert.equal(result.totalRegions,80);
 assert.deepEqual(result.countryCounts,counts);
 assert.equal(result.byCountry.JP.recommendations.length,3);
 assert.equal(result.globalTopWindows.length,10);
 assert.equal(result.itineraryPolicy.golfDays,3);
 assert.equal(result.summary.insufficientEvidenceRegions,0);
});
test("rejects missing regions and country distribution errors",()=>{
 const rows=fixture().slice(1);
 assert.throws(()=>buildEightCountryGolfRecommendations(rows),/exactly 80/);
});
test("keeps country shortlist windows regionally traceable",()=>{
 const result=buildEightCountryGolfRecommendations(fixture());
 for(const [code,group] of Object.entries(result.byCountry)){
  for(const row of group.recommendations){
   assert.equal(row.countryCode,code);
   assert.equal(row.travelDays,5);
   assert.equal(row.nights,4);
   assert.equal(row.golfDates.length,3);
  }
 }
});
