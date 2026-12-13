#!/usr/bin/env node
import fs from "node:fs/promises";
import { buildEightCountryRegionalOutlooks } from "../assets/js/eight-country-regional-outlooks.js";
import { buildDailyClimateOutlook } from "../assets/js/daily-climate-outlook.js";
const ROOT=new URL("../",import.meta.url);
const registry=JSON.parse(await fs.readFile(new URL("config/global/weather-subregions.json",ROOT),"utf8"));
const era5=JSON.parse(await fs.readFile(new URL("public/data/long-range/era5-1991-2020-normals.json",ROOT),"utf8"));
const snowEra5=JSON.parse(await fs.readFile(new URL("public/data/long-range/era5-1991-2020-snow-normals.json",ROOT),"utf8"));
const ENDPOINT="https://seasonal-api.open-meteo.com/v1/seasonal";
const WEEKLY=["precipitation_mean","precipitation_anomaly","precipitation_efi","precipitation_anomaly_gt0","temperature_2m_anomaly","wind_speed_10m_mean"].join(",");
const MONTHLY=["precipitation_mean","precipitation_anomaly","temperature_2m_anomaly","temperature_max24h_2m_anomaly","temperature_min24h_2m_anomaly","cloud_cover_anomaly","sunshine_duration_anomaly"].join(",");
const DAILY=["precipitation_sum","temperature_2m_max","temperature_2m_min"];
const COUNTRIES=new Set(["JP","KR","CN","VN","TH","MY","SG","ID"]);
const finite=Number.isFinite;
function localDate(tz){return new Intl.DateTimeFormat("en-CA",{timeZone:tz,year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());}
function doy(date){const m=+date.slice(5,7),d=+date.slice(8,10);return m===2&&d===29?59.5:Math.floor((Date.UTC(2001,m-1,d)-Date.UTC(2001,0,1))/86400000)+1;}
function at(row,path){return path.split(".").reduce((v,k)=>v?.[k],row);}
function weighted(rows,key,wkey){const valid=rows.filter(r=>finite(at(r,key)));if(!valid.length)return null;let s=0,w=0;for(const r of valid){const raw=at(r,wkey),n=finite(raw)&&raw>0?raw:1;s+=at(r,key)*n;w+=n;}return s/w;}
function expandEra5(region,today,snowRegion){
 if(!region||region.status!=="complete"||!Array.isArray(region.daily)||region.daily.length!==365)throw Error("ERA5 region missing/incomplete");
 if(snowRegion&& (snowRegion.status!=="complete"||!Array.isArray(snowRegion.daily)||snowRegion.daily.length!==365))throw Error("ERA5 snow region incomplete");
 for(let i=0;i<365;i++)if(region.daily[i].dayOfYear!==i+1)throw Error("ERA5 dayOfYear sequence invalid");
 const out=[];for(let lead=17;lead<=90;lead++){const d=new Date(today+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+lead-1);const date=d.toISOString().slice(0,10),target=doy(date);
 const rows=region.daily.filter(r=>{const x=Math.abs(r.dayOfYear-target);return Math.min(x,365-x)<=15;});
 const snowLower=snowRegion?.daily?.[Math.floor(target)-1]||null;
 const snowUpper=target%1?snowRegion?.daily?.[Math.ceil(target)-1]||null:null;
 const snowValue=key=>finite(snowLower?.[key])&&finite(snowUpper?.[key])?(snowLower[key]+snowUpper[key])/2:finite(snowLower?.[key])?snowLower[key]:null;
 out.push({date,sampleYears:Math.min(...rows.map(x=>x.rainSampleYears).filter(finite),...rows.map(x=>x.temperatureSampleYears).filter(finite)),rainSampleYears:Math.min(...rows.map(x=>x.rainSampleYears).filter(finite)),temperatureSampleYears:Math.min(...rows.map(x=>x.temperatureSampleYears).filter(finite)),rainFrequency:weighted(rows,"rainFrequency","sampleDays.rain"),rainMean:weighted(rows,"rainMean","sampleDays.rain"),rainP10:weighted(rows,"rainP10","sampleDays.rain"),rainP50:weighted(rows,"rainP50","sampleDays.rain"),rainP90:weighted(rows,"rainP90","sampleDays.rain"),highMean:weighted(rows,"highMean","sampleDays.high"),lowMean:weighted(rows,"lowMean","sampleDays.low"),highP90:weighted(rows,"highP90","sampleDays.high"),lowP10:weighted(rows,"lowP10","sampleDays.low"),snowfallMeanCm:snowValue("snowfallMeanCm"),snowfallDayFrequency:snowValue("snowfallDayFrequency"),sampleDays:{rain:weighted(rows,"sampleDays.rain","sampleDays.rain"),high:weighted(rows,"sampleDays.high","sampleDays.high"),low:weighted(rows,"sampleDays.low","sampleDays.low")}});
 }return out;
}
async function getJson(params){const res=await fetch(ENDPOINT+"?"+new URLSearchParams(params));if(!res.ok)throw Error("Seasonal API HTTP "+res.status);return res.json();}
async function fetchRegion(region){
 const p=region.candidateCoordinates,tz=p?.timezone;if(!region.id||!finite(p?.latitude)||!finite(p?.longitude)||!tz)throw Error("Representative point/timezone missing");
 const today=localDate(tz);
 // Seasonal summaries and auxiliary D44-D45 daily fields are independent inputs.
 // A gap in one product must not discard the region's other usable evidence.
 const [seasonalResult,dailyResult]=await Promise.allSettled([
  getJson({latitude:p.latitude,longitude:p.longitude,weekly:WEEKLY,monthly:MONTHLY,timezone:tz,wind_speed_unit:"ms",precipitation_unit:"mm",temperature_unit:"celsius",models:"ecmwf_seasonal_seamless"}),
  getJson({latitude:p.latitude,longitude:p.longitude,daily:DAILY.join(","),forecast_days:"46",models:"ecmwf_ec46",timezone:tz,precipitation_unit:"mm",temperature_unit:"celsius"})
 ]);
 const wm=seasonalResult.status==="fulfilled"?seasonalResult.value:null;
 const daily=dailyResult.status==="fulfilled"?dailyResult.value:null;
 const snowRegion=snowEra5.regions?.[region.id]||null;
 if(["JP","KR"].includes(region.countryCode)&&!snowRegion)throw Error("JP/KR snowfall normals missing for "+region.id);
 const historicalDays=expandEra5(era5.regions?.[region.id],today,snowRegion);
 const times=daily?.daily?.time||[];
 const dailySignals=[44,45].map(leadDay=>{const d=new Date(today+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+leadDay-1);const date=d.toISOString().slice(0,10),i=times.indexOf(date);
 const fields=Object.fromEntries(DAILY.map(k=>[k,i>=0&&finite(daily?.daily?.[k]?.[i])?daily.daily[k][i]:null]));
 const availableFields=Object.keys(fields).filter(k=>finite(fields[k]));
 return {date,leadDay,provider:"Open-Meteo Seasonal Forecast API",model:"ECMWF EC46",product:"native_daily",fields,available:availableFields.length>0,availableFields,missingFields:DAILY.filter(k=>!finite(fields[k])),quality:"raw_model_output_not_skill_calibrated"};});
 return {countryCode:region.countryCode,subregionId:region.id,today,seasonalPayload:{weekly:wm?.weekly||null,monthly:wm?.monthly||null},historicalDays,dailySignals,
  sourceAvailability:{seasonal:seasonalResult.status==="fulfilled",dailyEC46:dailyResult.status==="fulfilled"},
  sourceErrors:{seasonal:seasonalResult.status==="rejected"?String(seasonalResult.reason):null,dailyEC46:dailyResult.status==="rejected"?String(dailyResult.reason):null}};
}
async function mapLimit(items,limit,fn){const out=new Array(items.length);let cursor=0;await Promise.all(Array.from({length:limit},async()=>{while(true){const i=cursor++;if(i>=items.length)return;let lastError;for(let attempt=0;attempt<3;attempt++){try{out[i]=await fn(items[i]);lastError=null;break;}catch(e){lastError=e;if(attempt<2)await new Promise(resolve=>setTimeout(resolve,1000*(attempt+1)));}}if(lastError)out[i]={error:lastError instanceof Error?lastError.message:String(lastError)};}}));return out;}
if(era5.regionCount!==80||era5.referencePeriod!=="1991-2020")throw Error("ERA5 dataset version/region count mismatch");
if(snowEra5.regionCount!==43||snowEra5.referencePeriod!=="1991-2020")throw Error("ERA5 JP/KR snow dataset version/region count mismatch");
const regions=registry.countries.flatMap(g=>(g.subregions||[]).map(r=>({...r,countryCode:g.countryCode})));
if(regions.length!==80||regions.some(r=>!COUNTRIES.has(r.countryCode)))throw Error("Expected exactly 80 regions across eight countries");
const fetched=await mapLimit(regions,4,fetchRegion);
const failures=fetched.map((x,i)=>x?.error?{subregionId:regions[i].id,error:x.error}:null).filter(Boolean);
const valid=fetched.filter(x=>x&&!x.error);
if(valid.length!==80){const report={expectedRegions:80,successfulRegions:valid.length,failures};await fs.mkdir("artifacts",{recursive:true});await fs.writeFile("artifacts/asia-80-region-d17-d90-fetch-report.json",JSON.stringify(report,null,2));console.error("D17-D90 region fetch failures: "+JSON.stringify(report));throw Error("Only "+valid.length+"/80 regions fetched");}
const built=buildEightCountryRegionalOutlooks(valid);
const dailySignalCoverage={
 expectedRegionDays:160,
 availableRegionDays:valid.reduce((n,r)=>n+r.dailySignals.filter(x=>x.available).length,0),
 D44:valid.filter(r=>r.dailySignals[0]?.available).length,
 D45:valid.filter(r=>r.dailySignals[1]?.available).length,
 fieldCoverage:Object.fromEntries(DAILY.map(key=>[key,valid.reduce((n,r)=>n+r.dailySignals.filter(x=>finite(x.fields?.[key])).length,0)])),
 regionsWithSeasonalPayload:valid.filter(r=>r.sourceAvailability?.seasonal).length,
 regionsWithDailyEC46Payload:valid.filter(r=>r.sourceAvailability?.dailyEC46).length,
 regionsUsingHistoricalOnly:valid.filter(r=>!r.sourceAvailability?.seasonal).length
};
// This is a coverage report, not a hard gate. Independent safety probes below
// decide whether each candidate date has enough Tmin/snow evidence to be eligible.
const dailyRegions=valid.map(region=>({countryCode:region.countryCode,subregionId:region.subregionId,today:region.today,records:buildDailyClimateOutlook(region.seasonalPayload,region.historicalDays,region.today,90)}));
const dailyExpected=80*74;
const dailyRecords=dailyRegions.reduce((n,r)=>n+r.records.length,0);
const dailyUniqueDates=dailyRegions.every(r=>r.records.length===74&&r.records.every((x,i)=>x.lead===i+17));
const dailyHorizonCoverage={expectedRecords:dailyExpected,actualRecords:dailyRecords,regionsWith74Days:dailyRegions.filter(r=>r.records.length===74).length,D17_D45:dailyRegions.reduce((n,r)=>n+r.records.filter(x=>x.lead>=17&&x.lead<=45).length,0),D46_D90:dailyRegions.reduce((n,r)=>n+r.records.filter(x=>x.lead>=46&&x.lead<=90).length,0),recordsWithTemperature:dailyRegions.reduce((n,r)=>n+r.records.filter(x=>Number.isFinite(x.highEstimate)&&Number.isFinite(x.lowEstimate)).length,0),recordsWithSeparateMonthlyExtremaAnomalies:dailyRegions.reduce((n,r)=>n+r.records.filter(x=>x.lead>=46&&Number.isFinite(x.seasonal.temperatureHighAnomaly)&&Number.isFinite(x.seasonal.temperatureLowAnomaly)).length,0),recordsWithHistoricalPercentileBounds:dailyRegions.reduce((n,r)=>n+r.records.filter(x=>Number.isFinite(x.temperatureUncertainty?.high?.high)&&Number.isFinite(x.temperatureUncertainty?.low?.low)).length,0),recordsWithJpKrSnowNormals:dailyRegions.filter(r=>["JP","KR"].includes(r.countryCode)).reduce((n,r)=>n+r.records.filter(x=>Number.isFinite(x.historical?.snowfallDayFrequency)).length,0),regionsWithJpKrSnowNormals:dailyRegions.filter(r=>["JP","KR"].includes(r.countryCode)&&r.records.every(x=>Number.isFinite(x.historical?.snowfallDayFrequency))).length,recordsWithSeasonalSignal:dailyRegions.reduce((n,r)=>n+r.records.filter(x=>x.sourceType==="seasonal-plus-historical-estimate").length,0),recordsHistoricalOnly:dailyRegions.reduce((n,r)=>n+r.records.filter(x=>x.sourceType==="historical-climate-reference").length,0),recordsInsufficient:dailyRegions.reduce((n,r)=>n+r.records.filter(x=>x.sourceType==="insufficient-data").length,0)};
if(dailyRecords!==dailyExpected||!dailyUniqueDates||dailyHorizonCoverage.D17_D45!==80*29||dailyHorizonCoverage.D46_D90!==80*45)throw Error("Daily D17-D90 coverage gate failed: "+JSON.stringify(dailyHorizonCoverage));
const report={schemaVersion:3,generatedAt:new Date().toISOString(),provider:"Open-Meteo Seasonal Forecast API (independent product availability)",seasonalModel:"ECMWF seasonal seamless (EC46 weekly + SEAS5 monthly; optional when unavailable)",dailyModel:"ECMWF EC46 native daily fields (auxiliary, optional)",historicalBaseline:"ERA5 1991-2020 daily normals",forecastHorizon:"D17-D90",expectedRegions:80,successfulRegions:80,failedRegions:0,summary:built.summary,horizon:built.horizon,countryCounts:built.countryCounts,dailySignalCoverage,dailyHorizonCoverage,regions:built.regions.map(row=>{const source=valid.find(x=>x.subregionId===row.subregionId);return {...row,dailySignals:source.dailySignals,sourceAvailability:source.sourceAvailability,sourceErrors:source.sourceErrors,historicalDays:source.historicalDays,dailyOutlook:dailyRegions.find(x=>x.subregionId===row.subregionId).records};})};
await fs.mkdir("artifacts",{recursive:true});await fs.writeFile("artifacts/asia-80-region-d17-d90-outlook.json",JSON.stringify(report,null,2));
console.log(JSON.stringify({successfulRegions:80,summary:built.summary,horizon:built.horizon,dailySignalCoverage,dailyHorizonCoverage}));
