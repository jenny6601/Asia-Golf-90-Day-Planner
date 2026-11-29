#!/usr/bin/env node
import fs from "node:fs/promises";
import { buildEightCountryGolfRecommendations } from "../assets/js/eight-country-golf-recommendations.js";

const inputPath=process.argv[2]||"artifacts/asia-80-region-d17-d90-outlook.json";
const outputPath=process.argv[3]||"artifacts/asia-80-region-golf-recommendations.json";
const input=JSON.parse(await fs.readFile(inputPath,"utf8"));
if(input.expectedRegions!==80||input.successfulRegions!==80||input.failedRegions!==0)throw new Error("Input outlook artifact must contain 80 successful regions");
const safetyInputs=[
 "artifacts/asia-80-region-ec46-d44-d45-daily-probe.json",
 "artifacts/asia-80-region-seasonal-d47-d90-safety-probe.json"
].map(async path=>JSON.parse(await fs.readFile(path,"utf8")));
const safetyReports=await Promise.all(safetyInputs);
const safetyByRegion=new Map();
for(const report of safetyReports){
 if(report.summary?.failedRegions!==0)throw new Error("Safety probe has regional request failures: "+report.model);
 for(const region of report.regions||[]){
  const key=region.countryCode+"|"+region.subregionId;
  if(!safetyByRegion.has(key))safetyByRegion.set(key,[]);
  safetyByRegion.get(key).push(...(region.records||[]));
 }
}
const regions=(input.regions||[]).map(row=>{
 const safetySignals=safetyByRegion.get(row.countryCode+"|"+row.subregionId)||[];
 return {
  countryCode:row.countryCode,
  subregionId:row.subregionId,
  today:row.outlook?.today,
  outlook:row.outlook,
  dailySignals:row.dailySignals||[],
  historicalDays:row.historicalDays||[],
  safetySignals
 };
});
if(regions.length!==80||regions.some(row=>row.safetySignals.length===0))throw new Error("Safety evidence missing for one or more regional outlooks");
const report=buildEightCountryGolfRecommendations(regions);
report.sourceArtifact={
 file:inputPath,
 generatedAt:input.generatedAt,
 seasonalModel:input.seasonalModel,
 dailyModel:input.dailyModel,
 historicalBaseline:input.historicalBaseline
};
await fs.mkdir("artifacts",{recursive:true});
await fs.writeFile(outputPath,JSON.stringify(report,null,2));
console.log(JSON.stringify({
 totalRegions:report.totalRegions,
 summary:report.summary,
 regions:report.regions.map(region=>({
  countryCode:region.countryCode,subregionId:region.subregionId,
  monthlyRecommendations:region.monthlyRecommendations.map(month=>({
   month:month.month,status:month.status,
   recommendations:month.recommendations.map(({rank,startDate,endDate,golfDates,planningScore,confidence})=>({rank,startDate,endDate,golfDates,planningScore,confidence}))
  }))
 }))
}));
