import test from "node:test";
import assert from "node:assert/strict";
import {getAppMonthlyTop3Selection,getAppMonthlyTop3Months} from "../assets/js/monthly-top3-app-integration.js";
import {resetMonthlyTop3DatasetCache} from "../assets/js/monthly-top3-data-loader.js";

function dataset(){
 const regions=Array.from({length:80},(_,i)=>({
  countryCode:i===0?"JP":"KR",subregionId:i===0?"JP-OKI":"R"+i,
  subregionLabel:i===0?"沖繩":"測試分區",
  monthlyRecommendations:i===0?Array.from({length:12},(_,index)=>{
   const month="2027-"+String(index+1).padStart(2,"0");
   return {month,qualityStatus:"caution",qualityLabelZh:"有條件候選",
   displayPolicy:{status:"show_with_caution",guidanceZh:"保留候選並審慎比較",retainAllTop3:true,rankingMeaning:"同區相對排序"},
   recommendations:[1,2,3].map(rank=>({rank,startDate:month+"-01",endDate:month+"-05",
    golfDates:[month+"-02",month+"-03",month+"-04"],planningScore:80-rank*10,
    qualityScoreBand:"higher",qualityScoreLabelZh:"相對較高",
    displayPolicy:{status:"comparison_candidate",labelZh:"可供比較",reasons:[]}}))};
  }):[]
 }));
 return {product:"ASIA_80_REGION_MONTHLY_TOP3_WITH_DISPLAY_POLICY",
  displayPolicy:{applied:true},totalRegions:80,regions};
}
test("App facade returns selected region/month Top 3 from loaded data",async()=>{
 resetMonthlyTop3DatasetCache();const d=dataset();let calls=0;
 const model=await getAppMonthlyTop3Selection({countryCode:"JP",subregionId:"JP-OKI",month:"2027-01",
  subregion:{id:"JP-OKI",countryCode:"JP",label:"沖繩"},
  fetchImpl:async()=>{calls++;return {ok:true,json:async()=>d}}});
 assert.equal(model.regionLabel,"沖繩");
 assert.equal(model.recommendations.length,3);
 assert.equal(model.displayStatus,"show_with_caution");
 assert.deepEqual(model.recommendations.map(x=>x.rank),[1,2,3]);
 assert.equal(calls,1);
});
test("App facade returns null for an unselected or missing region/month",async()=>{
 resetMonthlyTop3DatasetCache();const d=dataset();
 const fetchImpl=async()=>({ok:true,json:async()=>d});
 assert.equal(await getAppMonthlyTop3Selection({fetchImpl}),null);
 assert.equal(await getAppMonthlyTop3Selection({countryCode:"JP",subregionId:"JP-OKI",month:"2027-03",fetchImpl}),null);
});

test("App facade exposes all 12 months for a selected subregion",async()=>{
 resetMonthlyTop3DatasetCache();const d=dataset();
 const months=await getAppMonthlyTop3Months({countryCode:"JP",subregionId:"JP-OKI",
  fetchImpl:async()=>({ok:true,json:async()=>d})});
 assert.equal(months.length,12);
 assert.equal(months[0],"2027-01");
 assert.equal(months[11],"2027-12");
 assert.deepEqual(months,[...months].sort());
});
