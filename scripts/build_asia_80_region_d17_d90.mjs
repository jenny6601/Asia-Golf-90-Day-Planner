#!/usr/bin/env node
import fs from "node:fs/promises";
import { buildEightCountryRegionalOutlooks } from "../assets/js/eight-country-regional-outlooks.js";

const ROOT = new URL("../", import.meta.url);
const REGISTRY_URL = new URL("config/global/weather-subregions.json", ROOT);
const ERA5_URL = new URL("public/data/long-range/era5-1991-2020-normals.json", ROOT);
const ENDPOINT = "https://seasonal-api.open-meteo.com/v1/seasonal";
const COUNTRIES = new Set(["JP","KR","CN","VN","TH","MY","SG","ID"]);
const WEEKLY = [
  "precipitation_mean","precipitation_anomaly","precipitation_efi",
  "precipitation_anomaly_gt0","temperature_2m_anomaly","wind_speed_10m_mean"
].join(",");
const MONTHLY = [
  "precipitation_mean","precipitation_anomaly","temperature_2m_anomaly",
  "cloud_cover_anomaly","sunshine_duration_anomaly"
].join(",");

function localDate(timezone, now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year:"numeric", month:"2-digit", day:"2-digit"
  }).format(now);
}
function dayOfYear(date) {
  const month=Number(date.slice(5,7)), day=Number(date.slice(8,10));
  if(month===2 && day===29) return 59.5;
  return Math.floor((Date.UTC(2001,month-1,day)-Date.UTC(2001,0,1))/86400000)+1;
}
function circularDistance(a,b) {
  const d=Math.abs(a-b);
  return Math.min(d,365-d);
}
function valueAt(row,path) {
  return path.split(".").reduce((value,key)=>value?.[key],row);
}
function weighted(rows,key,weightKey) {
  const valid=rows.filter(row=>Number.isFinite(valueAt(row,key)));
  if(!valid.length) return null;
  let sum=0,weights=0;
  for(const row of valid) {
    const value=valueAt(row,key), candidate=valueAt(row,weightKey);
    const w=Number.isFinite(candidate) && candidate>0 ? candidate : 1;
    sum+=value*w; weights+=w;
  }
  return sum/weights;
}
function expandEra5(region,today) {
  if(!region || region.status!=="complete" || !Array.isArray(region.daily) || region.daily.length!==365) {
    throw new Error("ERA5 region missing/incomplete");
  }
  for(let i=0;i<365;i++) if(region.daily[i].dayOfYear!==i+1) throw new Error("ERA5 dayOfYear sequence invalid");
  const history=[];
  for(let lead=17;lead<=90;lead++) {
    const dateObj=new Date(today+"T12:00:00Z");
    dateObj.setUTCDate(dateObj.getUTCDate()+lead-1);
    const date=dateObj.toISOString().slice(0,10);
    const target=dayOfYear(date);
    const rows=region.daily.filter(row=>circularDistance(row.dayOfYear,target)<=15);
    const rainSamples=weighted(rows,"sampleDays.rain","sampleDays.rain");
    const tempSamples=weighted(rows,"sampleDays.high","sampleDays.high");
    const rainFrequency=weighted(rows,"rainFrequency","sampleDays.rain");
    history.push({
      date,
      sampleYears:Math.min(...rows.map(x=>x.rainSampleYears).filter(Number.isFinite),...rows.map(x=>x.temperatureSampleYears).filter(Number.isFinite)),
      rainSampleYears:Math.min(...rows.map(x=>x.rainSampleYears).filter(Number.isFinite)),
      temperatureSampleYears:Math.min(...rows.map(x=>x.temperatureSampleYears).filter(Number.isFinite)),
      rainFrequency,
      rainMean:weighted(rows,"rainMean","sampleDays.rain"),
      rainP10:weighted(rows,"rainP10","sampleDays.rain"),
      rainP50:weighted(rows,"rainP50","sampleDays.rain"),
      rainP90:weighted(rows,"rainP90","sampleDays.rain"),
      highMean:weighted(rows,"highMean","sampleDays.high"),
      lowMean:weighted(rows,"lowMean","sampleDays.low"),
      sampleDays:{rain:rainSamples,high:tempSamples,low:weighted(rows,"sampleDays.low","sampleDays.low")}
    });
  }
  return history;
}
async function seasonal(point,timezone) {
  const params=new URLSearchParams({
    latitude:String(point.latitude),longitude:String(point.longitude),
    weekly:WEEKLY,monthly:MONTHLY,timezone,
    wind_speed_unit:"ms",precipitation_unit:"mm",temperature_unit:"celsius",
    models:"ecmwf_seasonal_seamless"
  });
  const response=await fetch(ENDPOINT+"?"+params);
  if(!response.ok) throw new Error("Seasonal API HTTP "+response.status);
  const payload=await response.json();
  return {
    weekly:payload.weekly?{
      time:payload.weekly.time,
      ...Object.fromEntries(["precipitation_mean","precipitation_anomaly","precipitation_efi","precipitation_anomaly_gt0","temperature_2m_anomaly","wind_speed_10m_mean"].map(k=>[k,payload.weekly[k]]))
    }:null,
    monthly:payload.monthly?{
      time:payload.monthly.time,
      ...Object.fromEntries(["precipitation_mean","precipitation_anomaly","temperature_2m_anomaly","cloud_cover_anomaly","sunshine_duration_anomaly"].map(k=>[k,payload.monthly[k]]))
    }:null
  };
}
async function mapLimit(items,limit,fn) {
  const output=new Array(items.length); let cursor=0;
  await Promise.all(Array.from({length:limit},async()=>{
    while(true) {
      const index=cursor++; if(index>=items.length) return;
      try { output[index]=await fn(items[index],index); }
      catch(error) { output[index]={error:error instanceof Error?error.message:String(error)}; }
    }
  }));
  return output;
}

const registry=JSON.parse(await fs.readFile(REGISTRY_URL,"utf8"));
const era5=JSON.parse(await fs.readFile(ERA5_URL,"utf8"));
if(era5.regionCount!==80 || era5.referencePeriod!=="1991-2020") throw new Error("ERA5 dataset version/region count mismatch");
const points=registry.countries.flatMap(group=>(group.subregions||[]).map(region=>({...region,countryCode:group.countryCode})));
if(points.length!==80 || points.some(x=>!COUNTRIES.has(x.countryCode))) throw new Error("Expected exactly 80 regions across eight countries");
const prepared=await mapLimit(points,4,async region=>{
  const regionId=region.id, point=region.candidateCoordinates, timezone=point?.timezone;
  if(!regionId || !Number.isFinite(point?.latitude) || !Number.isFinite(point?.longitude) || !timezone) throw new Error("Representative point/timezone missing");
  const today=localDate(timezone);
  const history=expandEra5(era5.regions?.[regionId],today);
  const forecast=await seasonal(point,timezone);
  return {countryCode:region.countryCode,subregionId:regionId,today,seasonalPayload:forecast,historicalDays:history};
});
const failures=prepared.map((x,i)=>x?.error?{subregionId:points[i].id,error:x.error}:null).filter(Boolean);
const valid=prepared.filter(x=>x&&!x.error);
if(valid.length!==80) {
  const report={schemaVersion:1,generatedAt:new Date().toISOString(),expectedRegions:80,successfulRegions:valid.length,failedRegions:failures.length,failures};
  await fs.mkdir("artifacts",{recursive:true});
  await fs.writeFile("artifacts/asia-80-region-d17-d90-fetch-report.json",JSON.stringify(report,null,2));
  throw new Error("Only "+valid.length+"/80 regions fetched; see partial report");
}
const output=buildEightCountryRegionalOutlooks(valid);
const report={
  schemaVersion:1,generatedAt:new Date().toISOString(),
  provider:"Open-Meteo Seasonal Forecast API",
  seasonalModel:"ECMWF seasonal seamless (EC46 weekly + SEAS5 monthly)",
  historicalBaseline:"ERA5 1991-2020 daily normals",
  forecastHorizon:"D17-D90",
  expectedRegions:80,successfulRegions:80,failedRegions:0,
  summary:output.summary,horizon:output.horizon,
  countryCounts:output.countryCounts,
  regions:output.regions
};
await fs.mkdir("artifacts",{recursive:true});
await fs.writeFile("artifacts/asia-80-region-d17-d90-outlook.json",JSON.stringify(report,null,2));
console.log(JSON.stringify({successfulRegions:80,summary:output.summary,horizon:output.horizon}));
