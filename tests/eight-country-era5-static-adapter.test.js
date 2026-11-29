import test from "node:test";
import assert from "node:assert/strict";
import {fetchCourseHistoricalMonthlyClimate,fetchCourseHistoricalWeekNormals} from "../assets/js/long-range-api.js";

function dataset(){
 const daily=Array.from({length:365},(_,i)=>({
  dayOfYear:i+1,sampleDays:{rain:900,high:900,low:900},rainSampleYears:30,temperatureSampleYears:30,
  rainFrequency:50,rainMean:2,rainP10:0,rainP50:1,rainP90:5,
  highMean:25,lowMean:15,highP90:29,lowP10:10
 }));
 return {schemaVersion:1,provider:"Open-Meteo Historical Weather API",model:"ERA5 reanalysis",
  referencePeriod:"1991-2020",regionCount:80,regions:{"JP-OKI-MAIN-SOUTH":{
   id:"JP-OKI-MAIN-SOUTH",status:"complete",daily
  }}};
}


function snowDataset(){
 const daily=Array.from({length:365},(_,i)=>({
  dayOfYear:i+1,sampleDays:930,snowfallMeanCm:i<31?0.2:0,
  snowfallDayFrequency:i<31?10:0
 }));
 return {schemaVersion:1,provider:"Open-Meteo Historical Weather API",model:"ERA5 reanalysis",
  referencePeriod:"1991-2020",regionCount:80,regions:{"JP-OKI-MAIN-SOUTH":{
   id:"JP-OKI-MAIN-SOUTH",status:"complete",daily
  }}};
}

test("80-region ERA5 static normals power historical weekly and monthly adapters",async()=>{
 let calls=0,requested=[];
 const fetchImpl=async url=>{
  calls++;const parsed=new URL(url);requested.push(parsed.pathname);
  return {ok:true,json:async()=>parsed.pathname.endsWith("snow-normals.json")?snowDataset():dataset()};
 };
 const course={id:"okinawa-test",subregionId:"JP-OKI-MAIN-SOUTH",regionalClimate:{subregionId:"JP-OKI-MAIN-SOUTH",representativePoint:{latitude:26.1,longitude:127.7},timezone:"Asia/Tokyo"}};
 const monthly=await fetchCourseHistoricalMonthlyClimate(course,fetchImpl);
 const weekly=await fetchCourseHistoricalWeekNormals(course,["2027-01-15"],fetchImpl);
 assert.equal(calls,2,"temperature/rain and snowfall datasets should each be fetched once");
 assert.ok(requested.some(path=>/era5-1991-2020-normals\.json$/.test(path)));
 assert.ok(requested.some(path=>/era5-1991-2020-snow-normals\.json$/.test(path)));
 assert.equal(monthly.source,"stored-80-region-era5-normals");
 assert.equal(monthly.monthly[0].rain,62);
 assert.equal(monthly.monthly[0].rainDays,15.5);
 assert.equal(monthly.monthly[0].high,25);
 assert.ok(Math.abs(monthly.monthly[0].snowfallCm-6.0)<1e-9,JSON.stringify(monthly.monthly[0]));
 assert.ok(Math.abs(monthly.monthly[0].snowfallDays-3.0)<1e-9);
 assert.equal(weekly.source,"stored-80-region-era5-normals");
 assert.equal(weekly.days[0].rainMean,2);
 assert.equal(weekly.days[0].rainFrequency,50);
 assert.equal(weekly.days[0].highMean,25);
 assert.equal(weekly.days[0].lowMean,15);
 assert.equal(weekly.days[0].sampleYears,30);
 assert.equal(weekly.days[0].feelsLikeMinMeanC,null,"do not fabricate feels-like without dewpoint and wind fields");
});

test("unknown static subregion fails closed instead of silently using another region",async()=>{
 const course={id:"unknown",subregionId:"XX-UNKNOWN"};
 const fetchImpl=async()=>({ok:true,json:async()=>dataset()});
 await assert.rejects(fetchCourseHistoricalWeekNormals(course,["2027-01-15"],fetchImpl),/缺少有效分區/);
});
