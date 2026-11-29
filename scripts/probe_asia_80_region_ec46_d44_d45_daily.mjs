#!/usr/bin/env node
// D17-D46 safety evidence probe; partial reports are retained for audit.
import fs from "node:fs/promises";

const ROOT = new URL("../", import.meta.url);
const REGISTRY_URL = new URL("config/global/weather-subregions.json", ROOT);
const ENDPOINT = "https://seasonal-api.open-meteo.com/v1/seasonal";
const COUNTS = { JP:37, KR:6, CN:7, VN:6, TH:7, MY:8, SG:1, ID:8 };
const DAILY_FIELDS = ["weather_code","temperature_2m_min","temperature_2m_max"];
const SNOW_COUNTRIES = new Set(["JP","KR"]);
const SNOW_CODES = new Set([71,73,75,77,85,86]);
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
    daily:DAILY_FIELDS.join(","),hourly:"snowfall",forecast_days:"46",
    models:"ecmwf_ec46",timezone,precipitation_unit:"mm",temperature_unit:"celsius"
  });
  const response=await fetch(ENDPOINT+"?"+params);
  if(!response.ok) throw new Error("Seasonal API HTTP "+response.status);
  return response.json();
}
function snowEvidenceForDate(payload,date) {
  const times=Array.isArray(payload.hourly?.time)?payload.hourly.time:[];
  const values=Array.isArray(payload.hourly?.snowfall)?payload.hourly.snowfall:[];
  const indexes=[];
  times.forEach((time,index)=>{if(String(time).slice(0,10)===date)indexes.push(index);});
  const validValues=indexes.map(index=>values[index]).filter(finite);
  const snowfallSum=validValues.length?validValues.reduce((sum,value)=>sum+value,0):null;
  return {
    hourlySnowfallSamples:validValues.length,
    hourlySnowfallSumCm:snowfallSum,
    snowfallObservedInForecast:finite(snowfallSum)&&snowfallSum>0,
    hourlySnowfallAvailable:validValues.length>0
  };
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
  const payload=await fetchDaily(point,timezone);
  const daily=payload.daily||{};
  const times=Array.isArray(daily.time)?daily.time:[];
  const dates=times.filter(date=>lead(date,today)>=17&&lead(date,today)<=46);
  const records=dates.map(date=>{
    const index=times.indexOf(date);
    const fields=Object.fromEntries(DAILY_FIELDS.map(key=>[key,index>=0&&finite(daily[key]?.[index])?daily[key][index]:null]));
    const snow=SNOW_COUNTRIES.has(region.countryCode)?snowEvidenceForDate(payload,date):null;
    const weatherCodeSnow=SNOW_COUNTRIES.has(region.countryCode)&&SNOW_CODES.has(Number(fields.weather_code));
    const dailySafetyAvailable=finite(fields.temperature_2m_min)&&(
      !SNOW_COUNTRIES.has(region.countryCode)||
      (snow?.hourlySnowfallAvailable&&fields.weather_code!==null)
    );
    return {
      date,leadDay:lead(date,today),fields,
      snow:snow?{...snow,weatherCodeSnow,snowRisk:snow.snowfallObservedInForecast||weatherCodeSnow}:null,
      safetyEvidence:{minimumTemperatureAvailable:finite(fields.temperature_2m_min),snowEvidenceAvailable:!SNOW_COUNTRIES.has(region.countryCode)||(snow?.hourlySnowfallAvailable&&fields.weather_code!==null),dailySafetyAvailable}
    };
  });
  return {
    countryCode:region.countryCode,subregionId:region.id,label:region.label||region.subregion||region.id,
    today,timezone:payload.timezone||timezone,model:payload.model||"ecmwf_ec46",records
  };
});
const failures=prepared.map((row,i)=>row?.error?{countryCode:regions[i].countryCode,subregionId:regions[i].id,error:row.error}:null).filter(Boolean);
const valid=prepared.filter(row=>row&&!row.error);
const expectedDays=30;
const summary={expectedRegions:80,successfulRegions:valid.length,failedRegions:failures.length,leadRange:"D17-D46"};
const allRecords=valid.flatMap(region=>region.records.map(record=>({...record,countryCode:region.countryCode})));
summary.coverage={
  expectedRegionDays:80*expectedDays,
  returnedRegionDays:allRecords.length,
  temperatureMinAvailable:allRecords.filter(row=>row.safetyEvidence.minimumTemperatureAvailable).length,
  dailySafetyAvailable:allRecords.filter(row=>row.safetyEvidence.dailySafetyAvailable).length,
  skippedForMissingSafetyEvidence:allRecords.filter(row=>!row.safetyEvidence.dailySafetyAvailable).length,
  jpKrExpectedRegionDays:43*expectedDays,
  jpKrSnowEvidenceAvailable:allRecords.filter(row=>SNOW_COUNTRIES.has(row.countryCode)&&row.safetyEvidence.snowEvidenceAvailable).length
};
summary.byCountry=Object.fromEntries(Object.keys(COUNTS).map(code=>{
  const rows=allRecords.filter(row=>row.countryCode===code);
  return [code,{
    expectedRegionDays:COUNTS[code]*expectedDays,
    returnedRegionDays:rows.length,
    temperatureMinAvailable:rows.filter(row=>row.safetyEvidence.minimumTemperatureAvailable).length,
    dailySafetyAvailable:rows.filter(row=>row.safetyEvidence.dailySafetyAvailable).length,
    snowEvidenceAvailable:SNOW_COUNTRIES.has(code)?rows.filter(row=>row.safetyEvidence.snowEvidenceAvailable).length:null
  }];
}));
const report={
  schemaVersion:2,generatedAt:new Date().toISOString(),
  provider:"Open-Meteo Seasonal Forecast API",model:"ECMWF EC46",
  purpose:"80-region D17-D46 daily minimum-temperature and JP/KR snowfall-evidence availability probe; not a suitability recommendation",
  dailyFields:DAILY_FIELDS,hourlyFields:["snowfall"],snowCountries:[...SNOW_COUNTRIES],
  snowWeatherCodes:[...SNOW_CODES],countryCounts:counts,summary,failures,regions:valid
};
await fs.mkdir("artifacts",{recursive:true});
await fs.writeFile("artifacts/asia-80-region-ec46-d44-d45-daily-probe.json",JSON.stringify(report,null,2));
console.log(JSON.stringify({summary,countryCounts:counts,failures}));
// Missing daily safety records are counted and skipped; only regional request failures fail this probe.
if(failures.length) process.exitCode=1;
