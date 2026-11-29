#!/usr/bin/env node
import fs from "node:fs/promises";
import { getMonthlyTop3DisplayModel } from "../assets/js/monthly-top3-display-adapter.js";

const EXPECTED={JP:37,KR:6,CN:7,VN:6,TH:7,MY:8,SG:1,ID:8};
const assert=(ok,msg)=>{if(!ok)throw new Error(msg);};
const [dataset,registry]=await Promise.all([
 fs.readFile(process.argv[2]||"artifacts/asia-80-region-monthly-top3-display-policy.json","utf8").then(JSON.parse),
 fs.readFile(process.argv[3]||"config/global/weather-subregions.json","utf8").then(JSON.parse)
]);
assert(dataset.displayPolicy?.applied===true,"Display policy is not applied");
const subregions=registry.countries.flatMap(country=>(country.subregions||[]).map(row=>({
 ...row,countryCode:country.countryCode,countryNameZh:country.countryNameZh
})));
assert(subregions.length===80,"App registry must contain exactly 80 subregions");
const counts=Object.fromEntries(Object.keys(EXPECTED).map(k=>[k,0]));
const monthCounts={};
let readBuckets=0,readRecommendations=0;
const failures=[];
for(const subregion of subregions){
 counts[subregion.countryCode]++;
 const region=dataset.regions.find(r=>r.countryCode===subregion.countryCode&&r.subregionId===subregion.id);
 assert(region,"Missing dataset region: "+subregion.countryCode+"/"+subregion.id);
 for(const monthRow of region.monthlyRecommendations||[]){
  const model=getMonthlyTop3DisplayModel(dataset,{
   countryCode:subregion.countryCode,subregionId:subregion.id,month:monthRow.month,subregion
  });
  assert(model,"Adapter returned null: "+subregion.id+" "+monthRow.month);
  assert(model.recommendations.length===3,"Top 3 count mismatch: "+subregion.id+" "+monthRow.month);
  assert(model.retainAllTop3===true,"Top 3 retention policy missing: "+subregion.id+" "+monthRow.month);
  assert(typeof model.guidanceZh==="string"&&model.guidanceZh.length>0,"Missing month guidance: "+subregion.id+" "+monthRow.month);
  assert(model.recommendations.every((row,i)=>row.rank===i+1),"Ranking/order mismatch: "+subregion.id+" "+monthRow.month);
  assert(model.recommendations.every(row=>typeof row.displayLabelZh==="string"&&Array.isArray(row.displayReasons)),
    "Missing per-recommendation display policy: "+subregion.id+" "+monthRow.month);
  monthCounts[monthRow.month]=(monthCounts[monthRow.month]||0)+1;
  readBuckets++;readRecommendations+=model.recommendations.length;
 }
}
for(const [code,n] of Object.entries(EXPECTED))assert(counts[code]===n,"Country coverage mismatch: "+code);
assert(readBuckets===240,"Expected 240 selectable region-month combinations, got "+readBuckets);
assert(readRecommendations===720,"Expected 720 recommendations, got "+readRecommendations);
assert(Object.values(monthCounts).every(n=>n===80),"Each month must cover all 80 subregions");
const report={valid:true,adapter:"monthly-top3-display-adapter",regions:subregions.length,
 countryCounts:counts,monthlyBuckets:readBuckets,monthlyCounts:monthCounts,
 recommendations:readRecommendations,artifact:process.argv[2]||"artifacts/asia-80-region-monthly-top3-display-policy.json",
 note:"Real artifact and App registry traversal only; no UI mutation and no deployment."};
await fs.mkdir("artifacts",{recursive:true});
await fs.writeFile("artifacts/asia-80-region-app-selection-read-audit.json",JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
