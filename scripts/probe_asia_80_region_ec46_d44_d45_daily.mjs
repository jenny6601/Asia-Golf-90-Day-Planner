#!/usr/bin/env node
import fs from "node:fs/promises";

const ROOT = new URL("../", import.meta.url);
const REGISTRY_URL = new URL("config/global/weather-subregions.json", ROOT);
const ENDPOINT = "https://seasonal-api.open-meteo.com/v1/seasonal";
const COUNTS = { JP:37, KR:6, CN:7, VN:6, TH:7, MY:8, SG:1, ID:8 };
const FIELDS = ["precipitation_sum","temperature_2m_max","temperature_2m_min"];
const finite = value => typeof value === "number" && Number.isFinite(value);
const addDays = (date,days) => {
  const d=new Date(date+"T12:00:00Z");
  d.setUTCDate(d.getUTCDate()+days);
  return d.toISOString().slice(0,10);
};
const lead = (date,today) => Math.round((Date.parse(date+"T12:00:00Z")-Date.parse(today+"T12:00:00Z"))/86400000)+1;
const localToday = timezone => new Intl.DateTimeFormat("en-CA",{
  timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit"
}).format(new Date());
async function mapLimit(items,limit,fn) {
  const output=new Array(items.length); let cursor=0;
  await Promise.all(Array.from({length:limit},async()=>{
    while(true) {
      const i=cursor++; if(i>=items.length)return;
      try { output[i]=await fn(items[i],i); }
      catch(error) { output[i]={error:error instanceof Error?error.message:String(error)}; }
    }
  }));
  return output;
}
async function fetchDaily(point,timezone) {
  const params=new URLSearchParams({
    latitude:String(point.latitude),longitude:String(point.longitude),
    daily:FIELDS.join(","),forecast_days:"46",models:"ecmwf_ec46",
    timezone,precipitation_unit:"mm",temperature_unit:"celsius"
  });
  const response=await fetch(ENDPOINT+"?"+params);
  if(!response.ok) throw new Error("Seasonal API HTTP "+response.status);
  return response.json();
}
const registry=JSON.parse(await fs.readFile(REGISTRY_URL,"utf8"));
const groups=registry.countries||[];
const regions=groups.flatMap(group=>(group.subregions||[]).map(region=>({...region,countryCode:group.countryCode})));
if(regions.length!==80) throw new Error("Expected 80 regions, got "+regions.length);
const counts=Object.fromEntries(Object.keys(COUNTS).map(code=>[code,0]));
for(const region of regions) {
  if(!Object.hasOwn(counts,region.countryCode)) throw new Error("Unexpected country "+region.countryCode);
  counts[region.countryCode]++;
}
for(const [code,count] of Object.entries(COUNTS)) if(counts[code]!==count) throw new Error("Country count mismatch "+code+": "+counts[code]);
const prepared=await mapLimit(regions,4,async region=>{
  const point=region.candidateCoordinates;
  if(!Number.isFinite(point?.latitude)||!Number.isFinite(point?.longitude)) throw new Error("Representative coordinate missing");
  const timezone=point.timezone||"UTC";
  const today=localToday(timezone);
  const dates=[addDays(today,43),addDays(today,44)];
  const payload=await fetchDaily(point,timezone);
  const daily=payload.daily||{};
  const times=Array.isArray(daily.time)?daily.time:[];
  const records=dates.map(date=>{
    const index=times.indexOf(date);
    const fields=Object.fromEntries(FIELDS.map(key=>[key,index>=0&&finite(daily[key]?.[index])?daily[key][index]:null]));
    return {date,leadDay:lead(date,today),available:Object.values(fields).some(finite),fields};
  });
  return {
    countryCode:region.countryCode,subregionId:region.id,label:region.label||region.subregion||region.id,
    today,timezone:payload.timezone||timezone,model:payload.model||"ecmwf_ec46",
    records
  };
});
const failures=prepared.map((row,i)=>row?.error?{countryCode:regions[i].countryCode,subregionId:regions[i].id,error:row.error}:null).filter(Boolean);
const valid=prepared.filter(row=>row&&!row.error);
const summary={
  expectedRegions:80,successfulRegions:valid.length,failedRegions:failures.length,
  D44:{available:valid.filter(row=>row.records[0]?.available).length,expected:80},
  D45:{available:valid.filter(row=>row.records[1]?.available).length,expected:80}
};
const report={
  schemaVersion:1,generatedAt:new Date().toISOString(),
  provider:"Open-Meteo Seasonal Forecast API",model:"ECMWF EC46",
  purpose:"80-region native daily EC46 probe for D44-D45; kept separate from weekly EC46 and ERA5 normals",
  fields:FIELDS,countryCounts:counts,summary,failures,regions:valid
};
await fs.mkdir("artifacts",{recursive:true});
await fs.writeFile("artifacts/asia-80-region-ec46-d44-d45-daily-probe.json",JSON.stringify(report,null,2));
console.log(JSON.stringify({summary,countryCounts:counts,failures}));
if(failures.length||summary.D44.available!==80||summary.D45.available!==80) process.exitCode=1;
