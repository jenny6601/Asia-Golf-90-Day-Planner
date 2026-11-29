import test from "node:test";
import assert from "node:assert/strict";
import { getMonthlyTop3DisplayModel } from "../assets/js/monthly-top3-display-adapter.js";

function fixture(){
 const recommendation=(rank,status,reasons=[])=>({
  rank,startDate:"2026-12-01",endDate:"2026-12-05",golfDates:["2026-12-02","2026-12-03","2026-12-04"],
  planningScore:rank===1?0:70,qualityScoreBand:rank===1?"very_low":"higher",
  qualityScoreLabelZh:rank===1?"極低分":"相對較高分",climateRiskLevel:"no_major_flag",confidence:"中等",
  displayPolicy:{status,labelZh:status==="do_not_highlight_as_preferred"?"不列為優先選項":"可供比較",reasons}
 });
 return {product:"ASIA_80_REGION_MONTHLY_TOP3_WITH_DISPLAY_POLICY",displayPolicy:{applied:true},
  regions:[{countryCode:"JP",subregionId:"JP-OKI",subregionLabel:"沖繩",monthlyRecommendations:[{
   month:"2026-12",qualityStatus:"caution",qualityLabelZh:"有條件的候選時段",
   displayPolicy:{status:"show_with_caution",guidanceZh:"請審慎比較",retainAllTop3:true,rankingMeaning:"僅為相對排序"},
   recommendations:[recommendation(1,"do_not_highlight_as_preferred",["score_too_low"]),
    recommendation(2,"comparison_candidate"),recommendation(3,"conditional_candidate")]
  }]}]};
}
test("adapts selected country, subregion and month without changing Top 3 order",()=>{
 const model=getMonthlyTop3DisplayModel(fixture(),{countryCode:"JP",subregionId:"JP-OKI",month:"2026-12"});
 assert.equal(model.regionLabel,"沖繩");
 assert.equal(model.displayStatus,"show_with_caution");
 assert.deepEqual(model.recommendations.map(x=>x.rank),[1,2,3]);
 assert.equal(model.recommendations[0].displayStatus,"do_not_highlight_as_preferred");
});
test("returns null for absent selection or a dataset without policy",()=>{
 assert.equal(getMonthlyTop3DisplayModel(fixture(),{countryCode:"JP",subregionId:"missing",month:"2026-12"}),null);
 const data=fixture();data.displayPolicy.applied=false;
 assert.equal(getMonthlyTop3DisplayModel(data,{countryCode:"JP",subregionId:"JP-OKI",month:"2026-12"}),null);
});
