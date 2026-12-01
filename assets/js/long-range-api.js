import { assessSeasonalRequestContract } from "./regional-provenance-binding.js";
/**
 * Long-range context adapter for ECMWF EC46 + SEAS5 via Open-Meteo.
 * These are weekly/monthly anomaly and ensemble diagnostics, NOT daily rain forecasts.
 */
export const OKINAWA_LONG_RANGE_POINTS = Object.freeze([
 {id:"north",label:"北部",place:"名護市",latitude:26.5916,longitude:127.9774},
 {id:"central",label:"中部",place:"沖繩市",latitude:26.3344,longitude:127.8056},
 {id:"south",label:"南部",place:"那霸市",latitude:26.2123,longitude:127.6792}
]);
const ENDPOINT="https://seasonal-api.open-meteo.com/v1/seasonal";
const WEEKLY=[
 "precipitation_mean","precipitation_anomaly","precipitation_efi",
 "precipitation_anomaly_gt0","precipitation_anomaly_gt10","precipitation_anomaly_gt20",
 "wind_speed_10m_mean","wind_speed_10m_anomaly","temperature_2m_mean","temperature_2m_anomaly"
].join(",");
const DAILY=["weather_code","temperature_2m_max","temperature_2m_min","temperature_2m_mean","wind_speed_10m_mean","cloud_cover_mean","sunshine_duration"].join(",");
const HOURLY=["precipitation","rain","showers","temperature_2m","apparent_temperature","weather_code","wind_speed_10m","wind_gusts_10m","cloud_cover","relative_humidity_2m"].join(",");
const MONTHLY=[
 "precipitation_mean","precipitation_anomaly","wind_speed_10m_mean","wind_speed_10m_anomaly",
 "temperature_2m_mean","temperature_2m_anomaly","temperature_min24h_2m_mean","temperature_max24h_2m_mean","cloud_cover_mean","cloud_cover_anomaly",
 "sunshine_duration_mean","sunshine_duration_anomaly"
].join(",");

const WEEKLY_SIGNAL_FIELDS=["precipitation_mean","precipitation_anomaly","precipitation_efi","precipitation_anomaly_gt0","temperature_2m_anomaly","wind_speed_10m_mean"];
const MONTHLY_SIGNAL_FIELDS=["precipitation_mean","precipitation_anomaly","temperature_2m_anomaly","wind_speed_10m_mean","cloud_cover_anomaly","sunshine_duration_anomaly"];
function validateSeasonalSection(section,kind){
 if(!section||!Array.isArray(section.time)||!section.time.length)return {data:null,validCount:0,fieldCount:0,reason:"missing-time"};
 const times=section.time.map(value=>String(value).slice(0,10));
 const validDate=times.every(value=>{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const parsed=new Date(value+"T00:00:00Z");
  return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
 });
 const sorted=times.every((value,index)=>index===0||value>times[index-1]);
 if(!validDate||!sorted)return {data:null,validCount:0,fieldCount:0,reason:"invalid-time-axis"};
 const data={time:times};
 if(kind==="weekly"){
  const mondayAligned=times.every(value=>new Date(value+"T00:00:00Z").getUTCDay()===1);
  const sevenDayCadence=times.every((value,index)=>index===0||
   Date.parse(value+"T00:00:00Z")-Date.parse(times[index-1]+"T00:00:00Z")===7*86400000);
  if(mondayAligned&&sevenDayCadence){
   data.validTo=times.map(value=>{
    const end=new Date(Date.parse(value+"T00:00:00Z")+6*86400000);
    return end.toISOString().slice(0,10);
   });
   data.periodEndDerivation="open-meteo-documented-weekly-7-day-axis";
  }
 }
 const allowed=kind==="weekly"?WEEKLY_SIGNAL_FIELDS:MONTHLY_SIGNAL_FIELDS;
 const usable=[];
 for(const key of allowed){
  const values=section[key];
  if(Array.isArray(values)&&values.length===times.length&&values.some(value=>typeof value==="number"&&Number.isFinite(value))){
   data[key]=values;
   usable.push(key);
  }
 }
 if(!usable.length)return {data:null,validCount:0,fieldCount:0,reason:"no-numeric-signal"};
 const reason=kind==="weekly"&&!data.validTo?"unverified-weekly-cadence":null;
 return {data,validCount:times.length,fieldCount:usable.length,reason};
}
function validateSeasonalPayload(payload){
 const weekly=validateSeasonalSection(payload?.weekly,"weekly");
 const monthly=validateSeasonalSection(payload?.monthly,"monthly");
 if(!weekly.data&&!monthly.data)throw new Error("未回傳有效的週／月季節訊號");
 return {
  weekly:weekly.data,monthly:monthly.data,
  quality:{
   weekly:{valid:!!weekly.data,periods:weekly.validCount,signalFields:weekly.fieldCount,reason:weekly.reason},
   monthly:{valid:!!monthly.data,periods:monthly.validCount,signalFields:monthly.fieldCount,reason:monthly.reason}
  }
 };
}
export async function fetchOkinawaLongRange(fetchImpl=fetch){
 const points=await Promise.all(OKINAWA_LONG_RANGE_POINTS.map(async point=>{
  const params=new URLSearchParams({
   latitude:String(point.latitude),longitude:String(point.longitude),
   weekly:WEEKLY,monthly:MONTHLY,daily:DAILY,hourly:HOURLY,
   forecast_days:"90",timezone:"Asia/Tokyo",
   wind_speed_unit:"ms",precipitation_unit:"mm",temperature_unit:"celsius",
   models:"ecmwf_seasonal_seamless"
  });
  const response=await fetchImpl(`${ENDPOINT}?${params}`);
  if(!response.ok)throw new Error(`${point.label} 長期展望 API HTTP ${response.status}`);
  const payload=await response.json();
  let validated;
  try{validated=validateSeasonalPayload(payload)}catch(error){throw new Error(`${point.label} ${error.message}`)}
  return {point,latitude:payload.latitude,longitude:payload.longitude,elevation:payload.elevation,timezone:payload.timezone,model:payload.model??"ECMWF seasonal seamless (EC46 + SEAS5)",fetchedAt:new Date().toISOString(),weeklyUnits:payload.weekly_units??null,monthlyUnits:payload.monthly_units??null,weekly:validated.weekly,monthly:validated.monthly,seasonalQuality:validated.quality,daily:payload.daily??null,hourly:payload.hourly??null};
 }));
 return {provider:"Open-Meteo Seasonal Forecast API",model:"ECMWF seasonal seamless (EC46 + SEAS5)",fetchedAt:new Date().toISOString(),timezone:"Asia/Tokyo",points};
}
/**
 * Convert precipitation EFI into a qualitative anomaly signal only.
 * EFI is relative to model climatology; this is not rainfall probability.
 */
export function interpretPrecipitationEfi(value){
 if(typeof value!=="number"||!Number.isFinite(value))return {label:"資料不足",tone:"unknown"};
 if(value>=0.8)return {label:"顯著偏濕訊號",tone:"wet"};
 if(value>=0.5)return {label:"偏濕訊號",tone:"wet"};
 if(value<=-0.8)return {label:"顯著偏乾訊號",tone:"dry"};
 if(value<=-0.5)return {label:"偏乾訊號",tone:"dry"};
 return {label:"接近模式氣候基準／訊號不明顯",tone:"neutral"};
}

export async function fetchCourseSeasonalForecast(course, fetchImpl = fetch, {
 metadataSnapshot = null
} = {}) {
 if (!course) throw new TypeError("球場資料不足，無法讀取長期趨勢");
 if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");
 const { latitude, longitude, timezone } = historicalLocation(course);
 const common = {
  latitude: String(latitude), longitude: String(longitude), timezone,
  wind_speed_unit: "ms", precipitation_unit: "mm", temperature_unit: "celsius"
 };
 const requestModel = async (model, variables) => {
  const params = new URLSearchParams({ ...common, ...variables, models: model });
  const requestUrl = ENDPOINT + "?" + params;
  const requestedAt = new Date().toISOString();
  const response = await fetchImpl(requestUrl);
  if (!response.ok) throw new Error(model + " 長期趨勢 API HTTP " + response.status);
  const payload = await response.json();
  const fetchedAt = new Date().toISOString();
  if (!payload || typeof payload !== "object") throw new Error(model + " API 回應格式錯誤");
  return { payload, requestedAt, fetchedAt, requestUrl, httpStatus: response.status ?? 200 };
 };
 // Separate model requests preserve the exact model lane. Global metadata is
 // supplied by the caller before regional requests; it is never inferred from
 // the forecast response or replaced by an older cached cycle.
 const [ec46Result, seas5Result] = await Promise.allSettled([
  requestModel("ecmwf_ec46", { weekly: WEEKLY }),
  requestModel("ecmwf_seas5", { monthly: MONTHLY })
 ]);
 const ec46Request = ec46Result.status === "fulfilled" ? ec46Result.value : null;
 const seas5Request = seas5Result.status === "fulfilled" ? seas5Result.value : null;
 const ec46 = ec46Request?.payload ?? null;
 const seas5 = seas5Request?.payload ?? null;
 const weeklyValidated = ec46
  ? validateSeasonalSection(ec46.weekly, "weekly")
  : { data: null, validCount: 0, fieldCount: 0, reason: "regional-request-failed" };
 const monthlyValidated = seas5
  ? validateSeasonalSection(seas5.monthly, "monthly")
  : { data: null, validCount: 0, fieldCount: 0, reason: "regional-request-failed" };
 const metadataFor = (model, lane) => {
  const snapshot = metadataSnapshot?.[lane] ?? null;
  return snapshot && snapshot.model === model && snapshot.status === "available"
   ? {
      model: snapshot.model,
      metadataUrl: snapshot.metadataUrl ?? null,
      status: snapshot.status,
      fetchedAt: snapshot.fetchedAt ?? null,
      lastRunInitialisationTime: snapshot.lastRunInitialisationTime ?? null,
      lastRunModificationTime: snapshot.lastRunModificationTime ?? null,
      lastRunAvailabilityTime: snapshot.lastRunAvailabilityTime ?? null,
      updateIntervalSeconds: snapshot.updateIntervalSeconds ?? null
     }
   : null;
 };
 const errorText = result => result?.status === "rejected"
  ? (result.reason instanceof Error ? result.reason.message : String(result.reason))
  : null;
 const laneEvidence = (model, request, result, lane) => {
  const globalModelMetadata = metadataFor(model, lane);
  const contractAudit = request ? assessSeasonalRequestContract({
   regionId: course?.regionalClimate?.subregionId || course?.id || null,
   requestedModel: model,
   requestUrl: request.requestUrl,
   requestStartedAt: request.requestedAt,
   fetchedAt: request.fetchedAt,
   httpStatus: request.httpStatus,
   responsePayload: request.payload,
   metadata: globalModelMetadata,
   auditNow: new Date().toISOString()
  }) : null;
  return {
   provider: "Open-Meteo Seasonal Forecast API",
   requestedModel: model,
   responseModel: request?.payload?.model ?? null,
   requestUrl: request?.requestUrl ?? null,
   httpStatus: request?.httpStatus ?? null,
   requestStartedAt: request?.requestedAt ?? null,
   fetchedAt: request?.fetchedAt ?? null,
   requestStatus: request ? "success" : "failed",
   error: errorText(result),
   issuedAt: null,
   generationTimeMs: Number.isFinite(request?.payload?.generationtime_ms)
    ? request.payload.generationtime_ms : null,
   globalModelMetadata,
   contractAudit
  };
 };
 const fetchedTimes = [ec46Request?.fetchedAt, seas5Request?.fetchedAt].filter(Boolean).sort();
 return {
  course,
  provider: "Open-Meteo Seasonal Forecast API",
  model: "ECMWF EC46 + ECMWF SEAS5 (separate model requests)",
  modelId: { weekly: "ecmwf_ec46", monthly: "ecmwf_seas5" },
  fetchedAt: fetchedTimes.at(-1) ?? null,
  sourceEvidence: {
   weekly: laneEvidence("ecmwf_ec46", ec46Request, ec46Result, "ec46"),
   monthly: laneEvidence("ecmwf_seas5", seas5Request, seas5Result, "seas5")
  },
  timezone: ec46?.timezone || seas5?.timezone || timezone,
  weekly: weeklyValidated.data,
  monthly: monthlyValidated.data,
  weeklyUnits: ec46?.weekly_units ?? null,
  monthlyUnits: seas5?.monthly_units ?? null,
  seasonalQuality: {
   weekly: {
    valid: !!weeklyValidated.data, periods: weeklyValidated.validCount,
    signalFields: weeklyValidated.fieldCount, reason: weeklyValidated.reason,
    requestStatus: ec46Request ? "success" : "failed"
   },
   monthly: {
    valid: !!monthlyValidated.data, periods: monthlyValidated.validCount,
    signalFields: monthlyValidated.fieldCount, reason: monthlyValidated.reason,
    requestStatus: seas5Request ? "success" : "failed"
   }
  },
  daily: ec46?.daily ?? null,
  hourly: ec46?.hourly ?? null
 };
}

// Resolve every course to its subregion's single approved representative point.
function historicalLocation(course){
 const point=course?.regionalClimate?.representativePoint;
 const latitude=Number.isFinite(point?.latitude)?point.latitude:course?.latitude;
 const longitude=Number.isFinite(point?.longitude)?point.longitude:course?.longitude;
 const timezone=course?.regionalClimate?.timezone||course?.timezone||"Asia/Tokyo";
 if(!Number.isFinite(latitude)||!Number.isFinite(longitude))throw new TypeError("球場或分區代表座標不足");
 return {latitude,longitude,timezone};
}
// Share one ERA5 daily archive request between all courses in the same subregion.
const historicalArchiveCache=new WeakMap();
let historicalRequestQueue=Promise.resolve();
async function loadHistoricalDailyArchive(course,fetchImpl,now){
 if(typeof fetchImpl!=="function")throw new TypeError("fetchImpl must be a function");
 let cache=historicalArchiveCache.get(fetchImpl);
 if(!cache){cache=new Map();historicalArchiveCache.set(fetchImpl,cache)}
 const startYear=1991,endYear=2020,location=historicalLocation(course),{latitude,longitude,timezone}=location;
 const key=[latitude,longitude,startYear,endYear,timezone].join("|");
 if(!cache.has(key)){
  const request=historicalRequestQueue.then(async()=>{
   const params=new URLSearchParams({latitude:String(latitude),longitude:String(longitude),
    start_date:startYear+"-01-01",end_date:endYear+"-12-31",
    daily:"temperature_2m_max,temperature_2m_min,dew_point_2m_mean,relative_humidity_2m_mean,wind_speed_10m_mean,wind_speed_10m_max,precipitation_sum,precipitation_hours,weather_code",
    timezone,temperature_unit:"celsius",wind_speed_unit:"ms",precipitation_unit:"mm",models:"era5"});
   const url="https://archive-api.open-meteo.com/v1/archive?"+params;
   let response=null;
   for(let attempt=0;attempt<3;attempt++){
    response=await fetchImpl(url);
    if(response.ok)break;
    const retryable=response.status===429||response.status>=500;
    if(!retryable||attempt===2)throw new Error("歷史逐日資料 API HTTP "+response.status);
    await new Promise(resolve=>setTimeout(resolve,1000*(attempt+1)));
   }
   const payload=await response.json(),daily=payload.daily;
   if(!daily?.time?.length)throw new Error("歷史逐日資料 API 未回傳有效逐日樣本");
   return {daily,startYear,endYear};
  });
  historicalRequestQueue=request.catch(()=>undefined);
  cache.set(key,request);
  request.catch(()=>{if(cache.get(key)===request)cache.delete(key)});
 }
 return cache.get(key);
}

/**
 * Thirty-year monthly climate baseline from ERA5 reanalysis.
 * Rain day threshold: daily precipitation >= 1.0 mm.
 * Maximum daily rainfall: maximum single-day total across the baseline years.
 */
const staticEra5Cache=new WeakMap();
async function loadStaticEra5Region(course,fetchImpl){
 const regionId=course?.regionalClimate?.subregionId||course?.regionalSubregionId||course?.subregionId;
 if(!regionId)return null;
 let cache=staticEra5Cache.get(fetchImpl);
 if(!cache){cache=new Map();staticEra5Cache.set(fetchImpl,cache)}
 if(!cache.has(regionId)){
  const request=(async()=>{
   const url=new URL("../../public/data/long-range/era5-1991-2020-normals.json",import.meta.url);
   const response=await fetchImpl(url);
   if(!response.ok)throw new Error("80 區 ERA5 氣候基準讀取失敗："+response.status);
   const dataset=await response.json();
   if(dataset?.regionCount!==80||dataset?.referencePeriod!=="1991-2020")throw new Error("80 區 ERA5 氣候基準版本或區域數不符");
   const region=dataset.regions?.[regionId];
   if(!region||region.id!==regionId||region.status!=="complete"||region.daily?.length!==365)throw new Error("ERA5 氣候基準缺少有效分區："+regionId);
   if(!region.daily.every((row,i)=>row.dayOfYear===i+1))throw new Error("ERA5 氣候基準日期序列錯誤："+regionId);
   let snowRegion=null;
   if(/^(JP|KR)-/.test(regionId)){
    const snowResponse=await fetchImpl(new URL("../../public/data/long-range/era5-1991-2020-snow-normals.json",import.meta.url));
    if(snowResponse.ok){
     const snowDataset=await snowResponse.json();
     if(snowDataset?.regionCount===43&&snowDataset?.referencePeriod==="1991-2020"){
      const candidate=snowDataset.regions?.[regionId];
      if(candidate?.id===regionId&&candidate.status==="complete"&&candidate.daily?.length===365&&candidate.daily.every((row,i)=>row.dayOfYear===i+1))snowRegion=candidate;
     }
    }
   }
   return {dataset,region,snowRegion};
  })();
  cache.set(regionId,request);
  request.catch(()=>{if(cache.get(regionId)===request)cache.delete(regionId)});
 }
 return cache.get(regionId);
}
const nestedValue=(object,path)=>path.split(".").reduce((value,key)=>value?.[key],object);
const staticMean=(rows,key,weightKey)=>{
 const valid=rows.filter(x=>Number.isFinite(nestedValue(x,key)));
 if(!valid.length)return null;
 const weights=valid.map(x=>{
  const weight=weightKey?nestedValue(x,weightKey):null;
  return Number.isFinite(weight)&&weight>0?weight:1;
 });
 return valid.reduce((sum,x,i)=>sum+nestedValue(x,key)*weights[i],0)/weights.reduce((a,b)=>a+b,0);
};
const staticEra5DaysForDate=(region,date)=>{
 const target=historicalDayNumber(date);
 return Array.from({length:365},(_,i)=>region.daily[i]).filter(row=>historicalCircularDistance(row.dayOfYear,target)<=15);
};
async function staticEra5Monthly(course,fetchImpl){
 const {dataset,region,snowRegion}=await loadStaticEra5Region(course,fetchImpl);
 const monthly=Array.from({length:12},(_,i)=>({month:i+1,years:30,rain:0,rainDays:0,snowfallCm:0,snowfallDays:0,lowValues:[],highValues:[],maxDailyRain:null,validRain:false,validSnow:false}));
 for(let index=0;index<region.daily.length;index++){
  const row=region.daily[index],snow=snowRegion?.daily?.[index];
  const bucketMonth=new Date(Date.UTC(2001,0,row.dayOfYear-1)).getUTCMonth();
  if(Number.isFinite(snow?.snowfallMeanCm)){monthly[bucketMonth].snowfallCm+=snow.snowfallMeanCm;monthly[bucketMonth].validSnow=true}
  if(Number.isFinite(snow?.snowfallDayFrequency)){monthly[bucketMonth].snowfallDays+=snow.snowfallDayFrequency/100;monthly[bucketMonth].validSnow=true}
  const date=new Date(Date.UTC(2001,0,row.dayOfYear-1));
  const bucket=monthly[date.getUTCMonth()];
  if(Number.isFinite(row.rainMean)){bucket.rain+=row.rainMean;bucket.rainDays+=Number.isFinite(row.rainFrequency)?row.rainFrequency/100:0;bucket.validRain=true}
  if(Number.isFinite(row.lowMean))bucket.lowValues.push(row.lowMean);
  if(Number.isFinite(row.highMean))bucket.highValues.push(row.highMean);
  if(Number.isFinite(row.rainP90))bucket.maxDailyRain=Math.max(bucket.maxDailyRain??0,row.rainP90);
 }
 return {course,provider:dataset.provider,model:dataset.model,startYear:1991,endYear:2020,referencePeriod:"1991-2020",rainDayThresholdMm:1,source:"stored-80-region-era5-normals",monthly:monthly.map(b=>({
  month:b.month,years:30,rain:b.validRain?b.rain:null,rainDays:b.validRain?b.rainDays:null,
  low:historicalMean(b.lowValues),high:historicalMean(b.highValues),
  avgDailyRain:b.validRain?b.rain/new Date(Date.UTC(2001,b.month,0)).getUTCDate():null,
  maxDailyRain:b.maxDailyRain,snowfallCm:b.validSnow?b.snowfallCm:null,snowfallDays:b.validSnow?b.snowfallDays:null
 }))};
}
async function staticEra5WeekNormals(course,dates,fetchImpl){
 const {dataset,region,snowRegion}=await loadStaticEra5Region(course,fetchImpl);
 return {course,startYear:1991,endYear:2020,referencePeriod:"1991-2020",windowDays:31,source:"stored-80-region-era5-normals",provider:dataset.provider,model:dataset.model,days:dates.map(date=>{
  const rows=staticEra5DaysForDate(region,date);
  const snowRows=snowRegion?staticEra5DaysForDate(snowRegion,date):[];
  const snowfallMeanCm=staticMean(snowRows,"snowfallMeanCm");
  const snowfallDayFrequency=staticMean(snowRows,"snowfallDayFrequency");
  const rain=staticMean(rows,"rainMean","sampleDays.rain"),high=staticMean(rows,"highMean","sampleDays.high"),low=staticMean(rows,"lowMean","sampleDays.low");
  const rainFrequency=staticMean(rows,"rainFrequency","sampleDays.rain");
  const p10=staticMean(rows,"rainP10","sampleDays.rain"),p50=staticMean(rows,"rainP50","sampleDays.rain"),p90=staticMean(rows,"rainP90","sampleDays.rain");
  const rainYears=Math.min(...rows.map(x=>x.rainSampleYears).filter(Number.isFinite));
  const tempYears=Math.min(...rows.map(x=>x.temperatureSampleYears).filter(Number.isFinite));
  const rainSamples=Math.round(staticMean(rows,"sampleDays.rain"));
  const tempSamples=Math.round(Math.min(staticMean(rows,"sampleDays.high"),staticMean(rows,"sampleDays.low")));
  return {date,sampleYears:Math.min(rainYears,tempYears),rainSampleYears:rainYears,temperatureSampleYears:tempYears,
   feelsLikeSampleYears:0,sampleDays:{rain:rainSamples,temperature:tempSamples,feelsLike:0},
   rainFrequency,rainMean:rain,rainMin:p10,rainMax:p90,rainP10:p10,rainP50:p50,rainP90:p90,rainStd:null,
   highMean:high,lowMean:low,highStd:null,lowStd:null,highMax:staticMean(rows,"highP90","sampleDays.high"),lowMin:staticMean(rows,"lowP10","sampleDays.low"),
   snowfallMeanCm,snowfallDayFrequency,
   humidityMean:null,windMean:null,windMax:null,feelsLikeMinMeanC:null,feelsLikeMaxMeanC:null,
   feelsLikeMinP10C:null,feelsLikeMinP90C:null,feelsLikeMaxP10C:null,feelsLikeMaxP90C:null,
   feelsLikeMethod:"未包含於已發布 80 區常態檔；不以缺值推算體感溫度",
   qualityFlags:["stored 80-region ERA5 1991-2020 daily normals","31-day window aggregates daily climatological quantiles; not pooled raw daily samples","dewpoint and wind fields unavailable in published normals"]
  };
 })};
}
export async function fetchCourseHistoricalMonthlyClimate(course, fetchImpl=fetch, now=new Date()){
 if(course?.regionalClimate?.subregionId||course?.regionalSubregionId||course?.subregionId)return staticEra5Monthly(course,fetchImpl);
 if(!course)throw new TypeError("球場資料不足，無法讀取歷史氣候");
 historicalLocation(course);
 const {daily,startYear,endYear}=await loadHistoricalDailyArchive(course,fetchImpl,now);
 const buckets=Array.from({length:12},()=>({years:new Set(),rainTotals:[],rainDays:[],dailyMax:0,low:[],high:[]}));
 const annual=new Map();
 for(let i=0;i<daily.time.length;i++){
  const date=daily.time[i],month=Number(date.slice(5,7))-1,year=Number(date.slice(0,4));
  const rain=daily.precipitation_sum?.[i],low=daily.temperature_2m_min?.[i],high=daily.temperature_2m_max?.[i];
  const key=year+"-"+month;
  if(!annual.has(key))annual.set(key,{month,rainTotal:0,rainDays:0,low:[],high:[],maxDaily:0,validRain:0});
  const y=annual.get(key);
  if(Number.isFinite(rain)){y.rainTotal+=rain;y.validRain++;if(rain>=1)y.rainDays++;y.maxDaily=Math.max(y.maxDaily,rain)}
  if(Number.isFinite(low))y.low.push(low);
  if(Number.isFinite(high))y.high.push(high);
 }
 for(const y of annual.values()){
  const b=buckets[y.month];b.years.add(y);if(y.validRain)b.rainTotals.push(y.rainTotal);
  b.rainDays.push(y.rainDays);if(y.validRain)b.dailyMax=Math.max(b.dailyMax,y.maxDaily);
  if(y.low.length)b.low.push(y.low.reduce((a,v)=>a+v,0)/y.low.length);
  if(y.high.length)b.high.push(y.high.reduce((a,v)=>a+v,0)/y.high.length);
 }
 const mean=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:null;
 return {course,provider:"Open-Meteo Historical Weather API",model:"ERA5 reanalysis",startYear,endYear,rainDayThresholdMm:1,monthly:buckets.map((b,i)=>({
  month:i+1,years:b.years.size,rain:mean(b.rainTotals),rainDays:mean(b.rainDays),
  low:mean(b.low),high:mean(b.high),avgDailyRain:mean(b.rainTotals)/new Date(Date.UTC(2000,i+1,0)).getUTCDate(),
  maxDailyRain:b.years.size?b.dailyMax:null
 }))};
}


/**
 * Historical same-calendar-day normals for a selected seven-day window.
 * Rain frequency is the share of matching calendar dates with >=1 mm,
 * not a forecast probability.
 */
function historicalApparentTemperatureC(airC,dewpointC,windMs){
 if(!Number.isFinite(airC)||!Number.isFinite(dewpointC)||!Number.isFinite(windMs)||windMs<0)return null;
 const saturation= t => 6.112*Math.exp((17.67*t)/(t+243.5));
 const vapor=Math.min(saturation(airC),saturation(dewpointC));
 const windKmh=windMs*3.6;
 if(airC<=10&&windKmh>=4.8){
  return 13.12+0.6215*airC-11.37*Math.pow(windKmh,0.16)+0.3965*airC*Math.pow(windKmh,0.16);
 }
 return airC+0.33*vapor-0.70*windMs-4.00;
}
const historicalQuantile=(values,q)=>{
 const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);
 if(!sorted.length)return null;
 const p=(sorted.length-1)*q,lo=Math.floor(p),hi=Math.ceil(p);
 return sorted[lo]+(sorted[hi]-sorted[lo])*(p-lo);
};
const historicalMean=values=>{
 const valid=values.filter(Number.isFinite);
 return valid.length?valid.reduce((sum,value)=>sum+value,0)/valid.length:null;
};
const historicalStd=values=>{
 const valid=values.filter(Number.isFinite);
 if(valid.length<2)return null;
 const avg=historicalMean(valid);
 return Math.sqrt(valid.reduce((sum,value)=>sum+(value-avg)**2,0)/(valid.length-1));
};
const historicalDayNumber=date=>{
 const month=Number(date.slice(5,7)),day=Number(date.slice(8,10));
 if(month===2&&day===29)return 59.5;
 return Math.floor((Date.UTC(2001,month-1,day)-Date.UTC(2001,0,1))/86400000)+1;
};
const historicalCircularDistance=(a,b)=>{
 const delta=Math.abs(a-b);
 return Math.min(delta,365-delta);
};

/**
 * Historical 31-day rolling climate normals around each target calendar date.
 * The App combines these historical baselines with weekly/monthly seasonal signals.
 */
export async function fetchCourseHistoricalWeekNormals(course,dates,fetchImpl=fetch,now=new Date()){
 if(course?.regionalClimate?.subregionId||course?.regionalSubregionId||course?.subregionId)return staticEra5WeekNormals(course,dates,fetchImpl);
 if(!course)throw new TypeError("球場資料不足");
 historicalLocation(course);
 const {daily,startYear,endYear}=await loadHistoricalDailyArchive(course,fetchImpl,now);
 return {course,startYear,endYear,referencePeriod:"1991-2020",windowDays:31,source:"ERA5",days:dates.map(date=>{
  const targetDay=historicalDayNumber(date),byYear=new Map();
  for(let i=0;i<daily.time.length;i++){
   const sourceDate=daily.time[i];
   if(historicalCircularDistance(historicalDayNumber(sourceDate),targetDay)>15)continue;
   const actualYear=Number(sourceDate.slice(0,4)),sourceDay=historicalDayNumber(sourceDate);
   const year=targetDay<=15&&sourceDay>=350?actualYear+1:targetDay>=350&&sourceDay<=15?actualYear-1:actualYear;
   if(!byYear.has(year))byYear.set(year,[]);
   const dew=daily.dew_point_2m_mean?.[i],wind=daily.wind_speed_10m_mean?.[i];
   const low=daily.temperature_2m_min?.[i],high=daily.temperature_2m_max?.[i];
   byYear.get(year).push({
    rain:daily.precipitation_sum?.[i],low,high,
    humidity:daily.relative_humidity_2m_mean?.[i],wind,
    feelLow:historicalApparentTemperatureC(low,dew,wind),
    feelHigh:historicalApparentTemperatureC(high,dew,wind)
   });
  }
  const years=[...byYear.entries()];
  const validFor=key=>{
   const selected=[];
   for(const [year,rows] of years){
    const leap=year%4===0&&(year%100!==0||year%400===0);
    const includesLeapDay=leap&&targetDay>=44.5&&targetDay<=74.5;
    const expectedDays=31+(includesLeapDay?1:0);
    const valid=rows.filter(row=>Number.isFinite(row[key]));
    if(valid.length>=Math.ceil(expectedDays*0.9))selected.push({year,values:valid.map(row=>row[key])});
   }
   return selected;
  };
  const flatten=groups=>groups.flatMap(group=>group.values);
  const rainGroups=validFor("rain"),lowGroups=validFor("low"),highGroups=validFor("high");
  const feelLowGroups=validFor("feelLow"),feelHighGroups=validFor("feelHigh");
  const humidityGroups=validFor("humidity"),windGroups=validFor("wind");
  const rain=flatten(rainGroups),low=flatten(lowGroups),high=flatten(highGroups);
  const feelLow=flatten(feelLowGroups),feelHigh=flatten(feelHighGroups);
  const humidity=flatten(humidityGroups),wind=flatten(windGroups);
  const wetDays=rain.filter(value=>value>=1);
  return {
   date,sampleYears:Math.min(rainGroups.length,lowGroups.length,highGroups.length),
   rainSampleYears:rainGroups.length,temperatureSampleYears:Math.min(lowGroups.length,highGroups.length),
   feelsLikeSampleYears:Math.min(feelLowGroups.length,feelHighGroups.length),
   sampleDays:{rain:rain.length,temperature:Math.min(low.length,high.length),feelsLike:Math.min(feelLow.length,feelHigh.length)},
   rainFrequency:rain.length?wetDays.length/rain.length*100:null,
   rainMean:historicalMean(rain),rainMin:rain.length?Math.min(...rain):null,rainMax:rain.length?Math.max(...rain):null,
   rainP10:historicalQuantile(rain,.1),rainP50:historicalQuantile(rain,.5),rainP90:historicalQuantile(rain,.9),
   rainStd:historicalStd(rain),highMean:historicalMean(high),lowMean:historicalMean(low),
   highStd:historicalStd(high),lowStd:historicalStd(low),
   highMax:high.length?Math.max(...high):null,lowMin:low.length?Math.min(...low):null,
   humidityMean:historicalMean(humidity),windMean:historicalMean(wind),
   windMax:wind.length?Math.max(...wind):null,
   feelsLikeMinMeanC:historicalMean(feelLow),feelsLikeMaxMeanC:historicalMean(feelHigh),
   feelsLikeMinP10C:historicalQuantile(feelLow,.1),feelsLikeMinP90C:historicalQuantile(feelLow,.9),
   feelsLikeMaxP10C:historicalQuantile(feelHigh,.1),feelsLikeMaxP90C:historicalQuantile(feelHigh,.9),
   feelsLikeMethod:"daily apparent-temperature estimate from Tmin/Tmax, mean dewpoint and mean wind; inputs are daily aggregates and not time-paired",
   qualityFlags:["31-day rolling calendar window","feels-like uses daily aggregate inputs; no direct solar load"]
  };
 })};
}
