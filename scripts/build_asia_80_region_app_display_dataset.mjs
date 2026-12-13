import fs from "node:fs/promises";
import {pathToFileURL} from "node:url";
const NAMES={JP:"日本",KR:"韓國",CN:"中國",VN:"越南",TH:"泰國",MY:"馬來西亞",SG:"新加坡",ID:"印尼"};
const COUNTS={JP:37,KR:6,CN:7,VN:6,TH:7,MY:8,SG:1,ID:8};
const assert=(v,m)=>{if(!v)throw new Error(m)};
const add=(s,n)=>{const d=new Date(s+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
function labels(status){
 if(status==="ranked")return ["compare_options","可比較候選時段","僅代表同一分區、同一月份內的相對排序；出發前仍須確認短期預報。"];
 if(status==="limited_evidence")return ["caution","資料有限，請審慎比較","保留實際符合安全條件的候選日期；中長期訊號不是逐日天氣預報。"];
 if(status==="no_safe_window")return ["safety_veto","沒有符合安全條件的時段","可評估的五天行程均觸發降雪或最低溫≤0°C排除；不以替代推薦補位。"];
 if(status==="insufficient_evidence")return ["insufficient_evidence","資料不足，暫無推薦","目前沒有足夠安全資料支持推薦，不補造日期。"];
 return ["no_clear_window","本月份沒有符合條件的推薦","本月份沒有合格時段，不以其他月份或其他分區資料補位。"];
}
export function buildAppDisplayDataset(raw,registry){
 assert(raw?.totalRegions===80&&raw.regions?.length===80,"來源必須包含80區");
 const subs=registry.countries.flatMap(c=>(c.subregions||[]).map(s=>({...s,countryCode:c.countryCode})));
 assert(subs.length===80,"App分區目錄必須有80區");
 const dir=new Map(subs.map(s=>[s.countryCode+"|"+s.id,s]));
 const months=[...new Set(raw.regions.flatMap(r=>(r.monthlyRecommendations||[]).map(m=>m.month)))].sort();
 assert(months.length>=3&&months.length<=4,"90天資料應涵蓋3至4個月份");
 const seen=new Set();
 const regions=raw.regions.map(r=>{
  const key=r.countryCode+"|"+r.subregionId,s=dir.get(key);
  assert(s&&!seen.has(key),"分區不存在或重複："+key);seen.add(key);
  const source=new Map((r.monthlyRecommendations||[]).map(m=>[m.month,m]));
  const monthlyRecommendations=months.map(month=>{
   const m=source.get(month),status=m?.status||(r.status==="insufficient_evidence"?(r.excludedForSafetyVeto>0?"no_safe_window":"insufficient_evidence"):"no_clear_window");
   const [qualityStatus,qualityLabelZh,guidanceZh]=labels(status);
   const recommendations=(m?.recommendations||[]).map(item=>{
    assert(item.travelDays===5&&item.nights===4&&item.golfDays===3,"行程天數錯誤："+key+" "+month);
    assert(item.golfDates?.length===3&&item.golfDates.every((d,i)=>d===add(item.startDate,i+1)),"打球日期不是第2至4天："+key+" "+month);
    assert(item.days?.length===3,"缺少每日安全證據："+key+" "+month);
    item.days.forEach(day=>{
     assert(day.safetyEvidenceAvailable===true&&day.safetyVeto===false&&Number.isFinite(day.minimumTemperatureC)&&day.minimumTemperatureC>0,"安全證據不完整或觸發低溫排除："+key+" "+day.date);
     if(["JP","KR"].includes(r.countryCode))assert(day.snowRisk===false,"日本／韓國降雪日不得推薦："+key+" "+day.date);
    });
    assert(item.golfDates.every((d,i)=>d===item.days[i].date),"安全日期與打球日期不一致："+key);
    const limited=item.confidence==="有限";
    return {...item,displayPolicy:{status:limited?"conditional_candidate":"comparison_candidate",labelZh:limited?"資料有限，審慎比較":"可供比較",reasons:limited?["limited_forecast_evidence"]:[]}};
   });
   return {month,status,qualityStatus,qualityLabelZh,climateReviewLabelZh:qualityLabelZh,
    displayPolicy:{status:status==="ranked"?"comparison_only":status==="limited_evidence"?"show_with_caution":"do_not_promote_month",labelZh:qualityLabelZh,guidanceZh,retainAllTop3:true,rankingMeaning:"僅代表同一分區、同一月份內的相對排序，不代表適打機率或保證"},
    candidatesEvaluated:m?.candidatesEvaluated||0,eligibleWindows:m?.eligibleWindows||0,recommendations};
  });
  const regionStatus=r.status==="insufficient_evidence"&&r.excludedForSafetyVeto>0?"no_safe_window":r.status;
  return {countryCode:r.countryCode,countryNameZh:NAMES[r.countryCode],subregionId:r.subregionId,subregionLabel:s.label||s.subregion||s.id,regionStatus,excludedForSafetyVeto:r.excludedForSafetyVeto,skippedForMissingSafetyEvidence:r.skippedForMissingSafetyEvidence,monthlyRecommendations};
 });
 for(const [code,count] of Object.entries(COUNTS))assert(regions.filter(r=>r.countryCode===code).length===count,"國家分區數錯誤："+code);
 assert(seen.size===80&&[...dir.keys()].every(k=>seen.has(k)),"來源與App分區不完全相符");
 const buckets=regions.reduce((n,r)=>n+r.monthlyRecommendations.length,0);
 const total=regions.reduce((n,r)=>n+r.monthlyRecommendations.reduce((x,m)=>x+m.recommendations.length,0),0);
 assert(buckets===80*months.length,"分區月份欄位數量錯誤");
 assert(total===raw.summary.totalMonthlyRecommendations,"轉換前後推薦筆數不同");
 return {schemaVersion:1,product:"ASIA_80_REGION_MONTHLY_TOP3_WITH_DISPLAY_POLICY",generatedAt:raw.generatedAt,
  source:{engine:raw.engine,sourceArtifact:raw.sourceArtifact,safetyPolicy:"Tmin <= 0°C veto；日本／韓國降雪 veto；缺少每日安全證據則略過該行程。"},
  displayPolicy:{version:1,applied:true,scope:"80區各自每月最多三筆",retainAllActualRecommendations:true,neverFillMissingRecommendations:true},
  totalRegions:80,months,monthlyRegionBuckets:buckets,totalRecommendations:total,countryCounts:raw.countryCounts,regions,
  summary:{...raw.summary,monthlyBuckets:buckets,months,totalMonthlyRecommendations:total}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const raw=JSON.parse(await fs.readFile(process.argv[2]||"artifacts/asia-80-region-golf-recommendations.json","utf8"));
 const reg=JSON.parse(await fs.readFile(process.argv[3]||"config/global/weather-subregions.json","utf8"));
 const out=buildAppDisplayDataset(raw,reg),path=process.argv[4]||"artifacts/asia-80-region-monthly-top3-display-policy.json";
 await fs.mkdir("artifacts",{recursive:true});await fs.writeFile(path,JSON.stringify(out,null,2));
 console.log(JSON.stringify({totalRegions:out.totalRegions,months:out.months,monthlyRegionBuckets:out.monthlyRegionBuckets,totalRecommendations:out.totalRecommendations}));
}