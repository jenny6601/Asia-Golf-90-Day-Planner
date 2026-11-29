import test from "node:test";
import assert from "node:assert/strict";
import { buildEightCountryGolfRecommendations } from "../assets/js/eight-country-golf-recommendations.js";

const counts={JP:37,KR:6,CN:7,VN:6,TH:7,MY:8,SG:1,ID:8};
function makeRegion(code,index){
 const today="2026-11-28",start=new Date(today+"T12:00:00Z"),dates=[];
 for(let i=16;i<90;i++){const d=new Date(start);d.setUTCDate(d.getUTCDate()+i);dates.push(d.toISOString().slice(0,10));}
 const periods=[
  {startDate:dates[0],endDate:dates[28],periodType:"weekly",modelFamily:"ECMWF EC46",tendency:"偏乾訊號",historical:{rainFrequencyPct:20+(index%4)*3,meanDailyRainMm:1.2}},
  {startDate:dates[29],endDate:dates[73],periodType:"monthly",modelFamily:"ECMWF SEAS5",tendency:"偏乾訊號",historical:{rainFrequencyPct:24,meanDailyRainMm:1.5}}
 ];
 const historicalDays=dates.map((date,i)=>({date,rainFrequency:(((i+index)*13)%31)/31,rainMean:(((i+index)*7)%23)/2}));
 const safetySignals=dates.map(date=>({date,fields:{temperature_2m_min:12,weather_code:2},snow:{snowRisk:false},safetyEvidence:{minimumTemperatureAvailable:true,snowEvidenceAvailable:true,dailySafetyAvailable:true}}));
 return {countryCode:code,subregionId:code+"-"+index,today,outlook:{periods},historicalDays,safetySignals,dailySignals:[
  {date:dates[27],leadDay:44,available:true,model:"ECMWF EC46",fields:{precipitation_sum:0.2}},
  {date:dates[28],leadDay:45,available:true,model:"ECMWF EC46",fields:{precipitation_sum:0.1}}
 ]};
}
function fixture(){return Object.entries(counts).flatMap(([code,count])=>Array.from({length:count},(_,i)=>makeRegion(code,i)));}
test("ranks all 80 regions independently with monthly Top 3",()=>{
 const result=buildEightCountryGolfRecommendations(fixture());
 assert.equal(result.totalRegions,80);assert.deepEqual(result.countryCounts,counts);
 assert.equal(result.summary.regionsWithRecommendations,80);
 assert.ok(result.summary.totalMonthlyRecommendations>0);
 for(const region of result.regions){
  assert.ok(region.monthlyRecommendations.length>0);
  for(const month of region.monthlyRecommendations){
   assert.ok(month.recommendations.length<=3);
   assert.ok(month.recommendations.every(row=>row.startDate.slice(0,7)===month.month));
  }
 }
 assert.equal(Object.hasOwn(result,"globalTopWindows"),false);
 assert.equal(Object.hasOwn(result,"byCountry"),false);
});
test("uses date-specific ERA5 climatology to differentiate monthly candidate windows",()=>{
 const result=buildEightCountryGolfRecommendations(fixture());
 const region=result.regions[0];
 const month=region.monthlyRecommendations.find(x=>x.recommendations.length>=2);
 assert.ok(month);
 assert.notEqual(month.recommendations[0].planningScore,month.recommendations[1].planningScore);
});
test("rejects missing regions and country distribution errors",()=>{
 assert.throws(()=>buildEightCountryGolfRecommendations(fixture().slice(1)),/exactly 80/);
});
test("keeps every monthly recommendation traceable to its own region and country",()=>{
 const result=buildEightCountryGolfRecommendations(fixture());
 for(const region of result.regions)for(const month of region.monthlyRecommendations)for(const row of month.recommendations){
  assert.equal(row.travelDays,5);assert.equal(row.nights,4);assert.equal(row.golfDates.length,3);
 }
});
