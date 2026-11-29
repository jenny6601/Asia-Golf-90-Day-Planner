#!/usr/bin/env node
import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

const EXPECTED={JP:37,KR:6,CN:7,VN:6,TH:7,MY:8,SG:1,ID:8};
const assert=(ok,msg)=>{if(!ok)throw new Error(msg);};
const isRain=f=>f==="very_high_historical_rain_risk"||f==="high_historical_rain_risk";
const isCold=f=>f==="daytime_cold_caution"||f==="severe_daytime_cold_caution";

export function buildClimateRiskDimensionAudit(dataset){
 assert(dataset?.totalRegions===80&&Array.isArray(dataset.regions)&&dataset.regions.length===80,"Expected 80 regions");
 const countryCounts=Object.fromEntries(Object.keys(EXPECTED).map(k=>[k,0]));
 const totals={windows:0,rainHigh:0,rainVeryHigh:0,coldCaution:0,coldSevere:0,otherFlags:0,noFlag:0};
 const monthly=new Map(),byCountry={};
 const rows=[];
 for(const region of dataset.regions){
  assert(Object.hasOwn(EXPECTED,region.countryCode),"Unknown country "+region.countryCode);
  countryCounts[region.countryCode]++;
  for(const month of region.monthlyRecommendations||[]){
   const key=region.countryCode+"|"+region.subregionId+"|"+month.month;
   const bucket={countryCode:region.countryCode,subregionId:region.subregionId,month:month.month,windows:0,rainHigh:0,rainVeryHigh:0,coldCaution:0,coldSevere:0,noFlag:0,rows:[]};
   for(const item of month.recommendations||[]){
    const flags=Array.isArray(item.climateRiskFlags)?item.climateRiskFlags:[];
    const rain=flags.includes("very_high_historical_rain_risk")?"very_high":flags.includes("high_historical_rain_risk")?"high":"none";
    const temperature=flags.includes("severe_daytime_cold_caution")?"severe_cold":flags.includes("daytime_cold_caution")?"cold_caution":"none";
    const other=flags.filter(f=>!isRain(f)&&!isCold(f));
    const row={countryCode:region.countryCode,subregionId:region.subregionId,month:month.month,rank:item.rank,startDate:item.startDate,endDate:item.endDate,planningScore:item.planningScore,confidence:item.confidence,rainRisk:rain,daytimeTemperatureRisk:temperature,otherFlags:other,climateRiskFlags:flags};
    rows.push(row);bucket.rows.push(row);bucket.windows++;totals.windows++;
    const c=byCountry[region.countryCode]||={windows:0,rainHigh:0,rainVeryHigh:0,coldCaution:0,coldSevere:0,noFlag:0};
    c.windows++;
    if(rain==="high"){totals.rainHigh++;bucket.rainHigh++;c.rainHigh++;}
    if(rain==="very_high"){totals.rainVeryHigh++;bucket.rainVeryHigh++;c.rainVeryHigh++;}
    if(temperature==="cold_caution"){totals.coldCaution++;bucket.coldCaution++;c.coldCaution++;}
    if(temperature==="severe_cold"){totals.coldSevere++;bucket.coldSevere++;c.coldSevere++;}
    if(!flags.length){totals.noFlag++;bucket.noFlag++;c.noFlag++;}
    totals.otherFlags+=other.length;
   }
   monthly.set(key,bucket);
  }
 }
 for(const [code,n] of Object.entries(EXPECTED))assert(countryCounts[code]===n,"Country count mismatch "+code);
 assert(totals.windows===720&&monthly.size===240,"Expected 720 windows in 240 region-month buckets");
 return {
  schemaVersion:1,audit:"ASIA_80_REGION_CLIMATE_RISK_DIMENSION_AUDIT",
  purpose:"Separate historical rainfall risk from daytime cold suitability; read-only, no ranking or UI changes",
  totalRegions:80,monthlyRegionBuckets:monthly.size,totalWindows:totals.windows,
  totals,byCountry,
  monthlyBuckets:[...monthly.values()].map(({rows,...bucket})=>({...bucket,review:
   bucket.rainVeryHigh||bucket.rainHigh||bucket.coldSevere||bucket.coldCaution?"show_separate_risk_dimensions":"no_major_flag"})),
  rows,
  note:"Rainfall and daytime temperature are reported as separate dimensions. Flags are historical screening cues, not daily forecasts or calibrated playability probabilities."
 };
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const input=JSON.parse(await fs.readFile(process.argv[2]||"artifacts/asia-80-region-monthly-top3-final.json","utf8"));
 const output=buildClimateRiskDimensionAudit(input);
 const out=process.argv[3]||"artifacts/asia-80-region-climate-risk-dimensions.json";
 await fs.mkdir("artifacts",{recursive:true});await fs.writeFile(out,JSON.stringify(output,null,2));
 console.log(JSON.stringify({totalRegions:output.totalRegions,monthlyRegionBuckets:output.monthlyRegionBuckets,totalWindows:output.totalWindows,totals:output.totals,byCountry:output.byCountry}));
}
