#!/usr/bin/env node
import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

const EXPECTED={JP:37,KR:6,CN:7,VN:6,TH:7,MY:8,SG:1,ID:8};
const finite=Number.isFinite;
const round=(n,d=2)=>finite(n)?Number(n.toFixed(d)):null;

export function buildScoreSaturationAudit(dataset){
 if(dataset?.totalRegions!==80||!Array.isArray(dataset.regions)||dataset.regions.length!==80)
  throw new Error("Score saturation audit requires exactly 80 regions");
 const byCountry={},regionMonthRows=[];
 const countryRows={};
 for(const [code,count] of Object.entries(EXPECTED))countryRows[code]={regions:0,regionMonthBuckets:0,recommendations:0,zeroScoreRecommendations:0,allZeroBuckets:0,identicalScoreBuckets:0,meanScoreSum:0,meanScoreCount:0};
 for(const region of dataset.regions){
  const code=region.countryCode;
  if(!EXPECTED[code])throw new Error("Unknown country "+code);
  countryRows[code].regions++;
  for(const month of region.monthlyRecommendations||[]){
   const items=month.recommendations||[];
   if(items.length!==3)throw new Error("Expected three recommendations: "+region.subregionId+" "+month.month);
   const scores=items.map(x=>x.planningScore);
   if(scores.some(x=>!finite(x)||x<0||x>100))throw new Error("Invalid planning score: "+region.subregionId+" "+month.month);
   const zeroCount=scores.filter(x=>x===0).length;
   const allZero=zeroCount===3;
   const identical=scores.every(x=>Math.abs(x-scores[0])<0.05);
   const row={
    countryCode:code,subregionId:region.subregionId,month:month.month,
    scores,zeroScoreCount:zeroCount,allZero,identical,
    riskLevels:items.map(x=>x.climateRiskLevel||"unknown"),
    confidence:items.map(x=>x.confidence||"unknown"),
    startDates:items.map(x=>x.startDate)
   };
   regionMonthRows.push(row);
   const c=countryRows[code];c.regionMonthBuckets++;c.recommendations+=3;c.zeroScoreRecommendations+=zeroCount;
   if(allZero)c.allZeroBuckets++;
   if(identical)c.identicalScoreBuckets++;
   for(const score of scores){c.meanScoreSum+=score;c.meanScoreCount++;}
  }
 }
 for(const [code,expected] of Object.entries(EXPECTED)){
  if(countryRows[code].regions!==expected)throw new Error(code+" region count mismatch");
 }
 for(const c of Object.values(countryRows)){c.meanPlanningScore=round(c.meanScoreCount?c.meanScoreSum/c.meanScoreCount:null);delete c.meanScoreSum;delete c.meanScoreCount;c.zeroScorePct=round(c.recommendations?100*c.zeroScoreRecommendations/c.recommendations:0);}
 const all=regionMonthRows;
 const allZero=all.filter(x=>x.allZero),identical=all.filter(x=>x.identical);
 const zeroRecommendations=Object.values(countryRows).reduce((s,x)=>s+x.zeroScoreRecommendations,0);
 return {
  schemaVersion:1,audit:"ASIA_80_REGION_TOP3_SCORE_SATURATION",
  purpose:"Detect score-floor saturation and rank tie risk in the existing heuristic; no score recalibration is applied.",
  valid:all.length===240&&Object.values(countryRows).reduce((s,x)=>s+x.recommendations,0)===720,
  totals:{regions:80,regionMonthBuckets:all.length,recommendations:720,zeroScoreRecommendations:zeroRecommendations,zeroScorePct:round(100*zeroRecommendations/720),allZeroBuckets:allZero.length,identicalScoreBuckets:identical.length},
  interpretation:{
   allZero:"All three candidate scores reached the zero floor; their rank order may be driven by tie-break rules rather than meaningful score separation.",
   identical:"All three scores are effectively tied (<0.05 point spread); inspect the underlying rain and model evidence before interpreting rank.",
   caution:"This audit diagnoses score saturation only. It does not recalibrate scores or claim forecast accuracy."
  },
  byCountry:countryRows,
  flaggedBuckets:all.filter(x=>x.allZero||x.identical)
 };
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const input=JSON.parse(await fs.readFile(process.argv[2]||"artifacts/asia-80-region-monthly-top3-display-policy.json","utf8"));
 const audit=buildScoreSaturationAudit(input);
 const output=process.argv[3]||"artifacts/asia-80-region-top3-score-saturation-audit.json";
 await fs.mkdir(output.slice(0,output.lastIndexOf("/"))||".",{recursive:true});
 await fs.writeFile(output,JSON.stringify(audit,null,2));
 console.log(JSON.stringify({valid:audit.valid,totals:audit.totals,byCountry:audit.byCountry,flaggedBuckets:audit.flaggedBuckets.length},null,2));
}
