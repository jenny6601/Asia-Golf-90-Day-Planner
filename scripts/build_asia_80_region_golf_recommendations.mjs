#!/usr/bin/env node
import fs from "node:fs/promises";
import { buildEightCountryGolfRecommendations } from "../assets/js/eight-country-golf-recommendations.js";

const inputPath=process.argv[2]||"artifacts/asia-80-region-d17-d90-outlook.json";
const outputPath=process.argv[3]||"artifacts/asia-80-region-golf-recommendations.json";
const input=JSON.parse(await fs.readFile(inputPath,"utf8"));
if(input.expectedRegions!==80||input.successfulRegions!==80||input.failedRegions!==0)throw new Error("Input outlook artifact must contain 80 successful regions");
const regions=(input.regions||[]).map(row=>({
 countryCode:row.countryCode,
 subregionId:row.subregionId,
 today:row.outlook?.today,
 outlook:row.outlook,
 dailySignals:row.dailySignals||[]
}));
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
 globalTopWindows:report.globalTopWindows.map(({rank,countryCode,subregionId,startDate,endDate,golfDates,planningScore,confidence})=>({rank,countryCode,subregionId,startDate,endDate,golfDates,planningScore,confidence})),
 byCountry:Object.fromEntries(Object.entries(report.byCountry).map(([code,value])=>[code,value.recommendations.map(({rank,subregionId,startDate,endDate,planningScore,confidence})=>({rank,subregionId,startDate,endDate,planningScore,confidence}))]))
}));
