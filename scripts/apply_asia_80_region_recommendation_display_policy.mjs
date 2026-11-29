#!/usr/bin/env node
import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

const EXPECTED={JP:37,KR:6,CN:7,VN:6,TH:7,MY:8,SG:1,ID:8};
const assert=(ok,msg)=>{if(!ok)throw new Error(msg);};

function recommendationDecision(item){
  const reasons=[];
  if(item.planningScore===0 || item.qualityScoreBand==="very_low"){
    reasons.push("score_too_low");
  } else if(item.qualityScoreBand==="low"){
    reasons.push("low_relative_score");
  }
  if(item.climateRiskLevel==="high") reasons.push("high_historical_climate_risk");
  else if(item.climateRiskLevel==="caution") reasons.push("climate_caution");
  if(item.confidence==="有限") reasons.push("limited_forecast_evidence");

  let status;
  if(reasons.includes("score_too_low")) status="do_not_highlight_as_preferred";
  else if(reasons.length) status="conditional_candidate";
  else status="comparison_candidate";
  return {
    status,
    labelZh: status==="do_not_highlight_as_preferred"?"不列為優先選項":
      status==="conditional_candidate"?"有條件候選":"可供比較",
    reasons
  };
}

export function applyRecommendationDisplayPolicy(dataset){
  assert(dataset?.totalRegions===80 && Array.isArray(dataset.regions) && dataset.regions.length===80,
    "Input must contain exactly 80 regions");
  assert(dataset.monthlyRegionBuckets===240 && dataset.totalRecommendations===720,
    "Input must contain exactly 240 monthly buckets and 720 recommendations");
  const countryCounts=Object.fromEntries(Object.keys(EXPECTED).map(k=>[k,0]));
  const monthStatusCounts={no_clear_window:0,caution:0,compare_options:0};
  const itemStatusCounts={do_not_highlight_as_preferred:0,conditional_candidate:0,comparison_candidate:0};
  let buckets=0,items=0;
  const regions=dataset.regions.map(region=>{
    assert(Object.hasOwn(EXPECTED,region.countryCode),"Unknown country: "+region.countryCode);
    countryCounts[region.countryCode]++;
    return {...region,monthlyRecommendations:region.monthlyRecommendations.map(month=>{
      buckets++;
      assert(["no_clear_window","caution","compare_options"].includes(month.qualityStatus),
        "Unknown monthly quality status: "+region.subregionId+" "+month.month);
      const displayStatus=month.qualityStatus==="no_clear_window"?"do_not_promote_month":
        month.qualityStatus==="caution"?"show_with_caution":"comparison_only";
      monthStatusCounts[month.qualityStatus]++;
      const recommendations=month.recommendations.map(item=>{
        items++;
        const policy=recommendationDecision(item);
        itemStatusCounts[policy.status]++;
        return {...item,displayPolicy:policy};
      });
      return {...month,displayPolicy:{
        status:displayStatus,
        labelZh:displayStatus==="do_not_promote_month"?"本月份沒有明顯適合時段":
          displayStatus==="show_with_caution"?"本月份推薦須審慎比較":"本月份可比較候選時段",
        guidanceZh:displayStatus==="do_not_promote_month"
          ?"保留三個時段供參考，但不應突出第一名；建議改看其他月份或相鄰分區"
          :displayStatus==="show_with_caution"
            ?"保留 Top 3，逐筆顯示分數、歷史氣候風險與資料可信度，不應只依排名決定"
            :"可比較三個候選時段；仍須於出發前以短期預報確認",
        retainAllTop3:true,
        rankingMeaning:"僅代表同一分區同一月份內的相對排序，不代表適打機率或保證"
      },recommendations};
    })};
  });
  for(const [code,count] of Object.entries(EXPECTED))
    assert(countryCounts[code]===count,"Country coverage mismatch: "+code);
  assert(buckets===240 && items===720,"Incomplete policy coverage");
  assert(Object.keys(monthStatusCounts).every(key=>monthStatusCounts[key]===dataset.qualityStatusCounts?.[key]) &&
    Object.keys(dataset.qualityStatusCounts||{}).every(key=>monthStatusCounts[key]===dataset.qualityStatusCounts[key]),
    "Monthly policy status counts do not match source quality status counts");
  return {
    ...dataset,
    product:"ASIA_80_REGION_MONTHLY_TOP3_WITH_DISPLAY_POLICY",
    displayPolicy:{
      version:1,
      applied:true,
      scope:"80 regions independently; each region-month Top 3 retained",
      rule:"Do not delete or re-rank candidates. Distinguish relative rank from recommendation suitability.",
      monthlyStatusCounts:monthStatusCounts,
      recommendationStatusCounts:itemStatusCounts,
      totalRegions:80,
      monthlyBuckets:buckets,
      recommendations:items,
      publication:"Display-policy layer generated for integration testing only; does not publish or deploy the app.",
      scoreCaveat:"Planning scores are heuristic relative screening scores, not calibrated playable-weather probabilities."
    },
    regions
  };
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const input=JSON.parse(await fs.readFile(process.argv[2]||"artifacts/asia-80-region-monthly-top3-final.json","utf8"));
  const output=applyRecommendationDisplayPolicy(input);
  const out=process.argv[3]||"artifacts/asia-80-region-monthly-top3-display-policy.json";
  await fs.mkdir("artifacts",{recursive:true});
  await fs.writeFile(out,JSON.stringify(output,null,2));
  console.log(JSON.stringify(output.displayPolicy));
}
