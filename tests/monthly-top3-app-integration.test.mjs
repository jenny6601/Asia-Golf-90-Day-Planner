import test from "node:test";
import assert from "node:assert/strict";
import {getAppMonthlyTop3Selection} from "../assets/js/monthly-top3-app-integration.js";
import {resetMonthlyTop3DatasetCache} from "../assets/js/monthly-top3-data-loader.js";

function dataset(){
 const regions=Array.from({length:80},(_,i)=>({
  countryCode:i===0?"JP":"KR",subregionId:i===0?"JP-OKI":"R"+i,
  subregionLabel:i===0?"沖繩":"測試分區",
  monthlyRecommendations:i===0?[{
   month:"2026-12",qualityStatus:"caution",qualityLabelZh:"有條件候選",
   displayPolicy:{status:"show_with_caution",guidanceZh:"保留候選並審慎比較",retainAllTop3:true,rankingMeaning:"同區相對排序"},
   recommendations:[1,2,3].map(rank=>({rank,startDate:"2026-12-01",endDate:"2026-12-05",
    golfDates:["2026-12-02","2026-12-03","2026-12-04"],planningScore:80-rank*10,
    qualityScoreBand:"higher",qualityScoreLabelZh:"相對較高",
    displayPolicy:{status:"comparison_candidate",labelZh:"可供比較",reasons:[]}}))
  }]:[]
 }));
 return {product:"ASIA_80_REGION_MONTHLY_TOP3_WITH_DISPLAY_POLICY",
  displayPolicy:{applied:true},totalRegions:80,regions};
}
test("App facade returns selected region/month Top 3 from loaded data",async()=>{
 resetMonthlyTop3DatasetCache();const d=dataset();let calls=0;
 const model=await getAppMonthlyTop3Selection({countryCode:"JP",subregionId:"JP-OKI",month:"2026-12",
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
