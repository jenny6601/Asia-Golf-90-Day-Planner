import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fetchCourseHistoricalMonthlyClimate,fetchCourseHistoricalWeekNormals} from "../assets/js/long-range-api.js";

const registry=JSON.parse(readFileSync(new URL("../config/global/weather-subregions.json",import.meta.url),"utf8"));
const allRegions=registry.countries.flatMap(country=>(country.subregions||[]).map(region=>({id:region.id,countryCode:country.countryCode})));
const allSubregions=registry.countries.flatMap(country=>(country.subregions||[]).map(region=>({...region,countryCode:country.countryCode})));
const publishedBaseline=JSON.parse(readFileSync(new URL("../public/data/long-range/era5-1991-2020-normals.json",import.meta.url),"utf8"));
const publishedSnow=JSON.parse(readFileSync(new URL("../public/data/long-range/era5-1991-2020-snow-normals.json",import.meta.url),"utf8"));
const publishedFetch=async url=>{
 const path=new URL(url).pathname;
 return {ok:true,json:async()=>path.endsWith("snow-normals.json")?publishedSnow:publishedBaseline};
};
function baselineDataset(){
 const daily=Array.from({length:365},(_,i)=>({
  dayOfYear:i+1,sampleDays:{rain:900,high:900,low:900},rainSampleYears:30,temperatureSampleYears:30,
  rainFrequency:50,rainMean:2,rainP10:0,rainP50:1,rainP90:5,
  highMean:25,lowMean:15,highP90:29,lowP10:10
 }));
 const regions=Object.fromEntries(allRegions.map(({id,countryCode})=>[id,{id,countryCode,status:"complete",daily}]));
 return {schemaVersion:1,provider:"Open-Meteo Historical Weather API",model:"ERA5 reanalysis",
  referencePeriod:"1991-2020",regionCount:80,regions};
}
function snowRegion(id){
 const daily=Array.from({length:365},(_,i)=>({
  dayOfYear:i+1,sampleDays:930,snowfallMeanCm:i<31?0.2:0,
  snowfallDayFrequency:i<31?10:0
 }));
 return {id,status:"complete",daily};
}
function snowDataset(regions=Object.fromEntries(allRegions.filter(x=>["JP","KR"].includes(x.countryCode)).map(({id})=>[id,snowRegion(id)]))){
 return {schemaVersion:1,provider:"Open-Meteo Historical Weather API",model:"ERA5 reanalysis",
  referencePeriod:"1991-2020",regionCount:43,regions};
}
function course(id){return {id,subregionId:id,regionalClimate:{subregionId:id,representativePoint:{latitude:26.1,longitude:127.7},timezone:"Asia/Tokyo"}};}

test("Japan and Korea monthly adapters load and calculate the 43-region snowfall baseline",async()=>{
 for(const id of ["JP-OKI-MAIN-SOUTH","KR-CAP-01"]){
  let baseCalls=0,snowCalls=0;
  const fetchImpl=async url=>{
   const path=new URL(url).pathname;
   if(path.endsWith("snow-normals.json")){snowCalls++;return {ok:true,json:async()=>snowDataset()};}
   baseCalls++;return {ok:true,json:async()=>baselineDataset()};
  };
  const monthly=await fetchCourseHistoricalMonthlyClimate(course(id),fetchImpl);
  assert.equal(baseCalls,1, id+" loads base ERA5 dataset once");
  assert.equal(snowCalls,1,id+" loads snowfall dataset once");
  assert.ok(Math.abs(monthly.monthly[0].snowfallCm-6)<1e-9,JSON.stringify(monthly.monthly[0]));
  assert.ok(Math.abs(monthly.monthly[0].snowfallDays-3)<1e-9);
  assert.equal(monthly.monthly[1].snowfallCm,0);
  assert.equal(monthly.monthly[1].snowfallDays,0);
 }
});

test("all 37 non-snow regions do not request or expose snowfall baseline",async()=>{
 const nonSnowRegions=allRegions.filter(x=>!["JP","KR"].includes(x.countryCode));
 assert.equal(nonSnowRegions.length,37);
 for(const {id,countryCode} of nonSnowRegions){
  let calls=0;
  const fetchImpl=async url=>{
   calls++;
   assert.ok(!new URL(url).pathname.endsWith("snow-normals.json"),countryCode+" "+id+" must not request snowfall");
   return {ok:true,json:async()=>baselineDataset()};
  };
  const monthly=await fetchCourseHistoricalMonthlyClimate(course(id),fetchImpl);
  assert.equal(calls,1,countryCode+" "+id+" should load only the base ERA5 dataset");
  assert.equal(monthly.monthly[0].snowfallCm,null,countryCode+" "+id+" must not expose snowfall");
  assert.equal(monthly.monthly[0].snowfallDays,null,countryCode+" "+id+" must not expose snowfall days");
 }
});

test("Japan and Korea fail closed when snowfall dataset is missing, malformed, or incomplete",async()=>{
 for(const snowPayload of [
  null,
  {schemaVersion:1,referencePeriod:"1991-2020",regionCount:42,regions:{}},
  snowDataset({"JP-OKI-MAIN-SOUTH":{id:"JP-OKI-MAIN-SOUTH",status:"complete",daily:[{dayOfYear:2} ]}})
 ]){
  const fetchImpl=async url=>{
   if(new URL(url).pathname.endsWith("snow-normals.json")){
    if(snowPayload===null)return {ok:false,status:404,json:async()=>({})};
    return {ok:true,json:async()=>snowPayload};
   }
   return {ok:true,json:async()=>baselineDataset()};
  };
  const monthly=await fetchCourseHistoricalMonthlyClimate(course("JP-OKI-MAIN-SOUTH"),fetchImpl);
  assert.equal(monthly.monthly[0].snowfallCm,null);
  assert.equal(monthly.monthly[0].snowfallDays,null);
  assert.equal(monthly.monthly[0].rain,62,"snow failure must not affect rainfall baseline");
 }
});

test("80-region ERA5 weekly and monthly temperature/rain adapters remain unchanged",async()=>{
 let calls=0;
 const fetchImpl=async url=>{
  calls++;
  const path=new URL(url).pathname;
  return {ok:true,json:async()=>path.endsWith("snow-normals.json")?snowDataset():baselineDataset()};
 };
 const monthly=await fetchCourseHistoricalMonthlyClimate(course("JP-OKI-MAIN-SOUTH"),fetchImpl);
 const weekly=await fetchCourseHistoricalWeekNormals(course("JP-OKI-MAIN-SOUTH"),["2027-01-15"],fetchImpl);
 assert.equal(calls,2,"base and snowfall datasets each fetched once per region");
 assert.equal(monthly.source,"stored-80-region-era5-normals");
 assert.equal(monthly.monthly[0].rain,62);
 assert.equal(monthly.monthly[0].rainDays,15.5);
 assert.equal(monthly.monthly[0].high,25);
 assert.equal(weekly.source,"stored-80-region-era5-normals");
 assert.equal(weekly.days[0].rainMean,2);
 assert.equal(weekly.days[0].rainFrequency,50);
 assert.equal(weekly.days[0].highMean,25);
 assert.equal(weekly.days[0].lowMean,15);
 assert.equal(weekly.days[0].sampleYears,30);
 assert.equal(weekly.days[0].feelsLikeMinMeanC,null,"do not fabricate feels-like without dewpoint and wind fields");
});

test("unknown static subregion fails closed instead of silently using another region",async()=>{
 const unknown=course("XX-UNKNOWN");
 const fetchImpl=async()=>({ok:true,json:async()=>baselineDataset()});
 await assert.rejects(fetchCourseHistoricalWeekNormals(unknown,["2027-01-15"],fetchImpl),/缺少有效分區/);
});


test("all 80 published regional baselines load through monthly and weekly App adapters",async()=>{
 assert.equal(publishedBaseline.regionCount,80);
 assert.equal(publishedSnow.regionCount,43);
 for(const region of allSubregions){
  const point=region.candidateCoordinates;
  const selected={id:region.representativeCourseId,subregionId:region.id,regionalClimate:{
   subregionId:region.id,
   representativePoint:{latitude:point.latitude,longitude:point.longitude},
   timezone:point.timezone
  }};
  const monthly=await fetchCourseHistoricalMonthlyClimate(selected,publishedFetch);
  assert.equal(monthly.source,"stored-80-region-era5-normals",region.id);
  assert.equal(monthly.monthly.length,12,region.id);
  assert.ok(monthly.monthly.every(x=>Number.isFinite(x.rain)&&Number.isFinite(x.high)&&Number.isFinite(x.low)),region.id+" monthly rain/temperature");
  const weekly=await fetchCourseHistoricalWeekNormals(selected,["2027-01-15","2027-07-15"],publishedFetch);
  assert.equal(weekly.source,"stored-80-region-era5-normals",region.id);
  assert.equal(weekly.days.length,2,region.id);
  assert.ok(weekly.days.every(x=>Number.isFinite(x.rainMean)&&Number.isFinite(x.rainFrequency)&&Number.isFinite(x.highMean)&&Number.isFinite(x.lowMean)&&x.sampleYears===30),region.id+" weekly normals");
  if(["JP","KR"].includes(region.countryCode)){
   assert.ok(monthly.monthly.every(x=>Number.isFinite(x.snowfallCm)&&Number.isFinite(x.snowfallDays)),region.id+" monthly snow");
   assert.ok(weekly.days.every(x=>Number.isFinite(x.snowfallMeanCm)&&Number.isFinite(x.snowfallDayFrequency)),region.id+" weekly snow");
  }else{
   assert.ok(monthly.monthly.every(x=>x.snowfallCm===null&&x.snowfallDays===null),region.id+" no non-JP/KR monthly snow");
   assert.ok(weekly.days.every(x=>x.snowfallMeanCm===null&&x.snowfallDayFrequency===null),region.id+" no non-JP/KR weekly snow");
  }
 }
});
