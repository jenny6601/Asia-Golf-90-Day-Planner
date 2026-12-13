import test from "node:test";
import assert from "node:assert/strict";
import {fetchOkinawaLongRange,interpretPrecipitationEfi,fetchCourseHistoricalWeekNormals,fetchCourseSeasonalForecast} from "../assets/js/long-range-api.js";

test("long-range adapter requests weekly and monthly ECMWF seasonal diagnostics for three Okinawa zones",async()=>{
 const urls=[];
 const mock=async url=>{
  urls.push(new URL(url));
  return {ok:true,json:async()=>({
   timezone:"Asia/Tokyo",latitude:26.5,longitude:127.8,
   weekly:{time:["2026-12-14"],precipitation_efi:[0.2],precipitation_anomaly_gt0:[55]},
   monthly:{time:["2027-01-01"],precipitation_anomaly:[3.2]}
  })};
 };
 const result=await fetchOkinawaLongRange(mock);
 assert.equal(urls.length,3);
 assert.deepEqual(result.points.map(x=>x.point.id),["north","central","south"]);
 for(const u of urls){
  assert.equal(u.origin,"https://seasonal-api.open-meteo.com");
  assert.equal(u.searchParams.get("forecast_days"),"90");
  assert.equal(u.searchParams.get("timezone"),"Asia/Tokyo");
  assert.equal(u.searchParams.get("models"),"ecmwf_seasonal_seamless");
  assert.match(u.searchParams.get("weekly"),/precipitation_efi/);
  assert.match(u.searchParams.get("weekly"),/precipitation_anomaly_gt0/);
  assert.match(u.searchParams.get("monthly"),/precipitation_anomaly/);
  assert.match(u.searchParams.get("daily"),/temperature_2m_max/);
  assert.match(u.searchParams.get("daily"),/sunshine_duration/);
  assert.match(u.searchParams.get("hourly"),/precipitation/);
  assert.match(u.searchParams.get("hourly"),/relative_humidity_2m/);
 }
});
test("long-range adapter fails closed on provider errors",async()=>{
 await assert.rejects(fetchOkinawaLongRange(async()=>({ok:false,status:502})),/API HTTP 502/);
});
test("EFI is interpreted as a qualitative anomaly signal, not probability",()=>{
 assert.equal(interpretPrecipitationEfi(0.9).tone,"wet");
 assert.equal(interpretPrecipitationEfi(-0.7).tone,"dry");
 assert.equal(interpretPrecipitationEfi(0.1).tone,"neutral");
 assert.equal(interpretPrecipitationEfi(null).tone,"unknown");
});


test("stored 80-region ERA5 normals preserve nested sample counts and sample-weighted means",async()=>{
 const daily=Array.from({length:365},(_,i)=>({
  dayOfYear:i+1,
  sampleDays:{rain:i+1,high:900,low:900},
  rainSampleYears:30,temperatureSampleYears:30,
  rainFrequency:50,rainMean:i+1,rainP10:0,rainP50:1,rainP90:4,
  highMean:25,lowMean:18,highP90:28,lowP10:15
 }));
 const dataset={
  regionCount:80,referencePeriod:"1991-2020",
  provider:"Open-Meteo Historical Weather API",model:"ERA5 reanalysis",
  regions:{test_region:{id:"test_region",status:"complete",daily}}
 };
 const mock=async()=>({ok:true,json:async()=>dataset});
 const course={id:"test-course",regionalClimate:{subregionId:"test_region",representativePoint:{latitude:26,longitude:128},timezone:"Asia/Tokyo"}};
 const result=await fetchCourseHistoricalWeekNormals(course,["2027-01-16"],mock);
 const day=result.days[0];
 const weighted=Array.from({length:31},(_,i)=>(i+1)*(i+1)).reduce((a,b)=>a+b,0)/
  Array.from({length:31},(_,i)=>i+1).reduce((a,b)=>a+b,0);
 assert.equal(day.sampleDays.rain,16);
 assert.equal(day.sampleDays.temperature,900);
 assert.equal(day.rainSampleYears,30);
 assert.ok(Math.abs(day.rainMean-weighted)<1e-10);
});

test("seasonal API rejects time axes with invalid or unsorted dates",async()=>{
 const course={id:"test-course",latitude:25,longitude:121,timezone:"Asia/Taipei"};
 const mock=async()=>({ok:true,json:async()=>({
  weekly:{time:["2026-12-14","2026-12-07"],precipitation_efi:[0.7,0.2]},
  monthly:{time:["2027-01-01"],precipitation_anomaly:[null]}
 })});
 await assert.rejects(fetchCourseSeasonalForecast(course,mock),/有效的週／月季節訊號/);
});

test("seasonal API ignores malformed metric arrays and keeps valid monthly fallback",async()=>{
 const course={id:"test-course",latitude:25,longitude:121,timezone:"Asia/Taipei"};
 const mock=async()=>({ok:true,json:async()=>({
  weekly:{time:["2026-12-14","2026-12-21"],precipitation_efi:[0.8]},
  monthly:{time:["2027-01-01"],precipitation_mean:[150],precipitation_anomaly:[25],temperature_2m_anomaly:[1]}
 })});
 const result=await fetchCourseSeasonalForecast(course,mock);
 assert.equal(result.weekly,null);
 assert.deepEqual(result.monthly.time,["2027-01-01"]);
 assert.equal(result.seasonalQuality.weekly.reason,"no-numeric-signal");
 assert.equal(result.seasonalQuality.monthly.valid,true);
 assert.equal(result.seasonalQuality.monthly.signalFields,3);
});

test("seasonal API rejects time-only or non-numeric payloads",async()=>{
 const course={id:"test-course",latitude:25,longitude:121,timezone:"Asia/Taipei"};
 const mock=async()=>({ok:true,json:async()=>({
  weekly:{time:["2026-12-14"],precipitation_efi:[null]},
  monthly:{time:["2027-01-01"],temperature_2m_anomaly:[null]}
 })});
 await assert.rejects(fetchCourseSeasonalForecast(course,mock),/有效的週／月季節訊號/);
});

test("seasonal API reports independent weekly and monthly coverage",async()=>{
 const course={id:"test-course",latitude:25,longitude:121,timezone:"Asia/Taipei"};
 const mock=async()=>({ok:true,json:async()=>({
  weekly:{time:["2026-12-14"],precipitation_efi:[0.6],precipitation_anomaly_gt0:[70]},
  monthly:{time:["2027-01-01"],precipitation_anomaly:[20]}
 })});
 const result=await fetchCourseSeasonalForecast(course,mock);
 assert.equal(result.seasonalQuality.weekly.valid,true);
 assert.equal(result.seasonalQuality.weekly.periods,1);
 assert.equal(result.seasonalQuality.weekly.signalFields,2);
 assert.equal(result.seasonalQuality.monthly.valid,true);
 assert.equal(result.seasonalQuality.monthly.signalFields,1);
});

test("seasonal API rejects impossible calendar dates instead of accepting normalized dates",async()=>{
 const course={id:"test-course",latitude:25,longitude:121,timezone:"Asia/Taipei"};
 const mock=async()=>({ok:true,json:async()=>({
  weekly:{time:["2027-02-30"],precipitation_efi:[0.7]},
  monthly:{time:["2027-02-01"],precipitation_anomaly:[null]}
 })});
 await assert.rejects(fetchCourseSeasonalForecast(course,mock),/有效的週／月季節訊號/);
});


test("Japan and Korea long-range historical day rows carry exact-date snowfall climatology",async()=>{
 const normalsDaily=Array.from({length:365},(_,i)=>({dayOfYear:i+1,sampleDays:{rain:30,high:30,low:30},rainSampleYears:30,temperatureSampleYears:30,rainFrequency:20,rainMean:1,rainP10:0,rainP50:1,rainP90:4,highMean:20,lowMean:12,highP90:25,lowP10:8}));
 const snowDaily=Array.from({length:365},(_,i)=>({dayOfYear:i+1,sampleDays:930,snowfallMeanCm:i===15?0.4:0,snowfallDayFrequency:i===15?18.5:0}));
 const mock=async url=>({ok:true,json:async()=>String(url).includes("snow-normals.json")?({regionCount:43,referencePeriod:"1991-2020",regions:{"JP-HKD-SAPPORO":{id:"JP-HKD-SAPPORO",status:"complete",daily:snowDaily}}}):({regionCount:80,referencePeriod:"1991-2020",provider:"ERA5",model:"ERA5",regions:{"JP-HKD-SAPPORO":{id:"JP-HKD-SAPPORO",status:"complete",daily:normalsDaily}}})});
 const course={id:"jp-course",regionalClimate:{subregionId:"JP-HKD-SAPPORO"}};
 const result=await fetchCourseHistoricalWeekNormals(course,["2027-01-16"],mock);
 assert.equal(result.days[0].snowfallDayFrequency,18.5);
 assert.equal(result.days[0].snowfallMeanCm,0.4);
});

test("Japan and Korea long-range historical adapter fails closed when snowfall normals are missing",async()=>{
 const normalsDaily=Array.from({length:365},(_,i)=>({dayOfYear:i+1,sampleDays:{rain:30,high:30,low:30},rainSampleYears:30,temperatureSampleYears:30,rainFrequency:20,rainMean:1,rainP10:0,rainP50:1,rainP90:4,highMean:20,lowMean:12,highP90:25,lowP10:8}));
 const mock=async url=>String(url).includes("snow-normals.json")?({ok:false,status:404}):({ok:true,json:async()=>({regionCount:80,referencePeriod:"1991-2020",provider:"ERA5",model:"ERA5",regions:{"KR-CAP-01":{id:"KR-CAP-01",status:"complete",daily:normalsDaily}}})});
 const course={id:"kr-course",regionalClimate:{subregionId:"KR-CAP-01"}};
 await assert.rejects(fetchCourseHistoricalWeekNormals(course,["2027-01-16"],mock),/缺少完整 ERA5 降雪日常態資料/);
});
