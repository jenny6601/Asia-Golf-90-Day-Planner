import fs from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {fetchCourseSeasonalForecast,fetchCourseHistoricalWeekNormals} from "../assets/js/long-range-api.js";
import {fetchCourseForecast} from "../assets/js/weather-api.js";
import {buildDailyClimateOutlook} from "../assets/js/daily-climate-outlook.js";
import {classifyMonthlyDay,summarizeMonthlyWeather,firstAvailableMetric} from "../assets/js/monthly-weather-summary.js";
import {partitionLiveValidationSubregions} from "../assets/js/live-validation-scope.js";

const countryOrder=["JP","KR","CN","VN","TH","MY","SG","ID"];
const today=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const add=(date,n)=>new Date(Date.parse(date+"T12:00:00Z")+n*86400000).toISOString().slice(0,10);
const finite=x=>typeof x==="number"&&Number.isFinite(x);
const median=values=>{const sorted=values.filter(finite).sort((a,b)=>a-b);if(!sorted.length)return null;const mid=Math.floor(sorted.length/2);return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;};
const referenceDate=today();
const dates=Array.from({length:74},(_,i)=>add(referenceDate,16+i)); // D17-D90
const fetchWithTimeout=async(url,options={})=>{
 const target=url instanceof URL?url:new URL(String(url));
 if(target.protocol==="file:"){
  const bytes=await fs.readFile(fileURLToPath(target));
  return new Response(bytes,{status:200,headers:{"content-type":target.pathname.endsWith(".json")?"application/json":"application/octet-stream"}});
 }
 let lastError;
 for(let attempt=0;attempt<4;attempt++){
  try{
   const response=await fetch(target,{...options,signal:AbortSignal.timeout(60000)});
   if(response.ok)return response;
   const retryable=response.status===429||response.status>=500;
   if(!retryable||attempt===3)throw new Error(`HTTP ${response.status} at ${target.hostname}`);
   const retryAfter=Number(response.headers.get("retry-after"));
   await sleep(Number.isFinite(retryAfter)&&retryAfter>0?Math.min(retryAfter*1000,15000):1000*Math.pow(2,attempt));
  }catch(error){
   lastError=error;
   const retryable=error instanceof TypeError||/timeout|fetch failed|network/i.test(String(error));
   if(!retryable||attempt===3)throw new Error(`Request failed at ${target.hostname}: ${String(error)}`,{cause:error});
   await sleep(1000*Math.pow(2,attempt));
  }
 }
 throw lastError;
};
const [countries,courses,registry]=await Promise.all([
 fs.readFile(new URL("../config/global/countries.json",import.meta.url),"utf8").then(JSON.parse),
 fs.readFile(new URL("../config/global/courses.json",import.meta.url),"utf8").then(JSON.parse),
 fs.readFile(new URL("../config/global/weather-subregions.json",import.meta.url),"utf8").then(JSON.parse)
]);
const subregions=registry.countries.flatMap(group=>(group.subregions||[]).map(s=>({...s,countryCode:group.countryCode,countryNameZh:group.countryNameZh})))
 .sort((a,b)=>countryOrder.indexOf(a.countryCode)-countryOrder.indexOf(b.countryCode)||a.id.localeCompare(b.id));
const {included:liveSubregions,excluded:excludedOkinawaSubregions}=partitionLiveValidationSubregions(subregions);
const byCourse=new Map(courses.map(course=>[course.id,course]));
for(const s of subregions){
 const c=byCourse.get(s.representativeCourseId);
 if(!c||c.countryCode!==s.countryCode||c.subregionId!==s.id||!Number.isFinite(s.candidateCoordinates?.latitude)||!Number.isFinite(s.candidateCoordinates?.longitude)||!s.candidateCoordinates?.timezone){
  throw new Error("Invalid regional representative configuration: "+s.id);
 }
 c.regionalClimate={representativePoint:{latitude:s.candidateCoordinates.latitude,longitude:s.candidateCoordinates.longitude},timezone:s.candidateCoordinates.timezone};
}
if(countries.length!==8||subregions.length!==80)throw new Error("Expected eight countries and 80 subregions");
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const results=[];
for(const subregion of liveSubregions){
 const course=byCourse.get(subregion.representativeCourseId);
 const result={countryCode:subregion.countryCode,countryNameZh:subregion.countryNameZh,subregionId:subregion.id,subregion:subregion.label||subregion.subregion,representativeCourseId:course?.id||null,representativeCourseName:course?.name||null,referenceDate};
 try{
  if(!course)throw new Error("Representative course missing from directory");
  const representativeCourse={...course,latitude:subregion.candidateCoordinates.latitude,longitude:subregion.candidateCoordinates.longitude,timezone:subregion.candidateCoordinates.timezone};
  const [shortForecast,seasonal,history]=await Promise.all([
   fetchCourseForecast([representativeCourse],fetchWithTimeout),
   fetchCourseSeasonalForecast(representativeCourse,fetchWithTimeout),
   fetchCourseHistoricalWeekNormals(representativeCourse,dates,fetchWithTimeout)
  ]);
  const actualDaily=shortForecast.courses?.[0]?.daily||{};
  let multiSourceSnapshot=null;
  try{multiSourceSnapshot=JSON.parse(await fs.readFile(new URL("../data/multi-source-course-forecasts/"+encodeURIComponent(course.id)+".json",import.meta.url),"utf8"));}catch{}
  const estimates=buildDailyClimateOutlook(seasonal,history.days,referenceDate,90);
  const summarize=rows=>({
   days:rows.length,
   combined:rows.filter(x=>x.sourceType==="seasonal-plus-historical-estimate").length,
   historyOnly:rows.filter(x=>x.sourceType==="historical-climate-reference").length,
   seasonalOnly:rows.filter(x=>x.sourceType==="seasonal-signal-without-daily-baseline").length,
   insufficient:rows.filter(x=>x.sourceType==="insufficient-data").length,
   missingHigh:rows.filter(x=>!finite(x.highEstimate)).length,
   missingLow:rows.filter(x=>!finite(x.lowEstimate)).length,
   missingRainAmount:rows.filter(x=>!finite(x.rainEstimate)).length,
   missingRainFrequency:rows.filter(x=>!finite(x.rainChanceEstimate)).length,
   minRainSampleYears:Math.min(...rows.map(x=>x.historicalRainSampleYears)),
   minTemperatureSampleYears:Math.min(...rows.map(x=>x.historicalTemperatureSampleYears))
  });
  const weekly=seasonal.weekly||{},monthly=seasonal.monthly||{};
  const coverage=(block,fields)=>Object.fromEntries(fields.map(k=>{
   const values=block?.[k]||[],expected=block?.time?.length||0,valid=values.filter(finite).length;
   return [k,{valid,expected,coverage:expected?valid/expected:0}];
  }));
  const early=estimates.filter(x=>x.lead>=17&&x.lead<=45),late=estimates.filter(x=>x.lead>=46&&x.lead<=90);
  result.seasonal={provider:seasonal.provider,model:seasonal.model,timezone:seasonal.timezone,weeklyCoverage:coverage(weekly,["precipitation_efi","precipitation_anomaly_gt0","precipitation_mean","precipitation_anomaly","temperature_2m_anomaly"]),monthlyCoverage:coverage(monthly,["precipitation_mean","precipitation_anomaly","temperature_2m_anomaly"])};
  result.historical={provider:history.provider||"Open-Meteo Historical Weather API",startYear:history.startYear,endYear:history.endYear,referencePeriod:history.referencePeriod,requestedDays:dates.length,returnedDays:history.days?.length||0};
  result.d17D45=summarize(early);result.d46D90=summarize(late);result.total=summarize(estimates);
  result.pass=estimates.length===74&&new Set(estimates.map(x=>x.date)).size===74&&estimates[0]?.lead===17&&estimates.at(-1)?.lead===90&&estimates.every(x=>["seasonal-plus-historical-estimate","historical-climate-reference"].includes(x.sourceType)&&finite(x.highEstimate)&&finite(x.lowEstimate)&&finite(x.rainEstimate)&&finite(x.rainChanceEstimate)&&x.historicalRainSampleYears>=8&&x.historicalTemperatureSampleYears>=8);
  // Monthly-engine contract: assess future calendar dates with the exact same production classifier.
  const monthlyChecks=[];
  const [refYear,refMonth]=referenceDate.slice(0,7).split("-").map(Number);
  for(let monthOffset=0;monthOffset<3;monthOffset++){
   const monthDate=new Date(Date.UTC(refYear,refMonth-1+monthOffset,1));
   const month=monthDate.toISOString().slice(0,7);
   const monthDates=Array.from({length:new Date(Date.UTC(monthDate.getUTCFullYear(),monthDate.getUTCMonth()+1,0)).getUTCDate()},(_,i)=>month+"-"+String(i+1).padStart(2,"0"));
   const dayRows=monthDates.map(date=>{
    const lead=Math.round((Date.parse(date+"T12:00:00Z")-Date.parse(referenceDate+"T12:00:00Z"))/86400000);
    if(lead>=0&&lead<=15){
     const i=(actualDaily.time||[]).indexOf(date);
     const vc=multiSourceSnapshot?.sources?.visualCrossing?.daily?.find(x=>x.date===date);
     const foreca=multiSourceSnapshot?.sources?.foreca?.daily?.find(x=>x.date===date);
     const rainFrequency=median([i>=0?actualDaily.precipitation_probability_max?.[i]:null,vc?.precipitationProbability,foreca?.precipitationProbability]);
     const rainAmount=median([i>=0?actualDaily.precipitation_sum?.[i]:null,vc?.precipitation,foreca?.precipitation]);
     const highTemp=median([i>=0?actualDaily.temperature_2m_max?.[i]:null,vc?.high,foreca?.high]);
     const classification=classifyMonthlyDay({rainFrequency,rainAmount,highTemp});
     return classification?{date,grade:classification.grade,sourceCount:[i>=0?actualDaily.precipitation_sum?.[i]:null,vc?.precipitation,foreca?.precipitation].filter(finite).length}:null;
    }
    const e=estimates.find(x=>x.date===date);
    if(lead>=16&&lead<=89&&e){
     const classification=classifyMonthlyDay({rainFrequency:e.rainChanceEstimate,rainAmount:e.rainEstimate,highTemp:e.highEstimate});
     return classification?{date,grade:classification.grade}:null;
    }
    const h=history.days.find(x=>x.date===date);
    if(h){
     const classification=classifyMonthlyDay({rainFrequency:h.rainFrequency,rainAmount:h.rainMean,highTemp:h.highMean});
     return classification?{date,grade:classification.grade}:null;
    }
    return null;
   }).filter(Boolean);
   const summary=summarizeMonthlyWeather(dayRows,referenceDate,monthDates);
   monthlyChecks.push({month,expectedDays:summary.expectedDays,validDays:summary.validDays,coverage:summary.coverage,label:summary.label,counts:summary.counts,pass:summary.validDays<=summary.expectedDays});
  }
  result.monthlyChecks=monthlyChecks;
 }catch(error){result.error=String(error);result.cause=error?.cause?String(error.cause):null;result.pass=false;result.fetchFailureStage=/archive-api/.test(String(error))?"historical ERA5 archive":/seasonal-api/.test(String(error))?"ECMWF seasonal API":/api.open-meteo.com/.test(String(error))?"Open-Meteo forecast API":/file:/.test(String(error))?"local static climatology file":"request/configuration (see endpoint hostname in error)";}
 results.push(result);
 if(results.length%5===0)console.log("Validated subregions:",results.length,"/",subregions.length);
 await sleep(250);
}
const countrySummary=countryOrder.map(code=>{
 const rows=results.filter(x=>x.countryCode===code);
 return {countryCode:code,countryNameZh:rows[0]?.countryNameZh||code,subregions:rows.length,passed:rows.filter(x=>x.pass).length,failed:rows.filter(x=>!x.pass).length,meanD17D45Coverage:rows.length?rows.reduce((s,x)=>s+(x.d17D45?.combined||0),0)/(rows.length*29):0,meanD46D90Coverage:rows.length?rows.reduce((s,x)=>s+(x.d46D90?.combined||0),0)/(rows.length*45):0};
});
const report={generatedAt:new Date().toISOString(),referenceDate,horizon:"D17-D90 (74 days)",scope:"All eight countries; live forecast validation covers all 80 regional representative points, including all five Okinawa subregions. Each point is paired with the Open-Meteo model forecast, ECMWF seasonal signal plus historical baseline, and the monthly VC + Foreca snapshots where available.",method:"For each representative point, validate D01-D16 with Open-Meteo plus available Visual Crossing and Foreca daily snapshots using the production median-per-metric aggregation and classifier; validate D17-D90 with ECMWF seasonal signals plus ERA5 1991-2020 same-calendar-day normals. This validates data completeness and rule consistency, not forecast skill.",countrySummary,subregionResults:results,scopeCounts:{configuredSubregions:subregions.length,liveValidationSubregions:liveSubregions.length,excludedOkinawaSubregions:excludedOkinawaSubregions.length},excludedByScope:excludedOkinawaSubregions.map(x=>({countryCode:x.countryCode,subregionId:x.id,label:x.label||x.subregion||x.id})),allPass:results.length===80&&excludedOkinawaSubregions.length===0&&results.every(x=>x.pass),limitations:["ERA5 is reanalysis, not on-course observations.","ECMWF seasonal weekly/monthly fields are anomaly context, not deterministic daily forecasts.","rainChanceEstimate is adjusted historical wet-day frequency, not calibrated daily precipitation probability.","A passing data-completeness gate does not establish forecast accuracy; archived forecast-versus-observation pairs are needed for skill verification.","Monthly sample checks use the same production classifier and do not alter UI or thresholds."]};
await fs.mkdir("artifacts/eight-country-validation",{recursive:true});
await fs.writeFile("artifacts/eight-country-validation/eight-country-90day-validation.json",JSON.stringify(report,null,2));
const lines=["# Eight-Country D17-D90 and Monthly Engine Validation","",`Generated: ${report.generatedAt}`,`Reference date (Asia/Taipei): ${referenceDate}`,"",`**Live validation:** ${results.length}/80 regional points including Okinawa; **excluded:** ${excludedOkinawaSubregions.length}; **overall:** ${report.allPass?"PASS":"FAIL"}`,"","| Country | Subregions | Passed | Failed | D17-D45 combined coverage | D46-D90 combined coverage |","|---|---:|---:|---:|---:|---:|",...countrySummary.map(x=>`| ${x.countryNameZh} | ${x.subregions} | ${x.passed} | ${x.failed} | ${(x.meanD17D45Coverage*100).toFixed(1)}% | ${(x.meanD46D90Coverage*100).toFixed(1)}% |`),"","## Per-subregion result","", "| Country | Subregion | Representative | D17-D45 | D46-D90 | Missing core fields | Error | Result |","|---|---|---|---:|---:|---:|---|---|",...results.map(x=>`| ${x.countryNameZh||x.countryCode} | ${x.subregion||x.subregionId} | ${x.representativeCourseName||"—"} | ${x.d17D45?.combined??0}/29 | ${x.d46D90?.combined??0}/45 | ${(x.total?.missingHigh||0)+(x.total?.missingLow||0)+(x.total?.missingRainAmount||0)+(x.total?.missingRainFrequency||0)} | ${(x.error||"—").replaceAll("|","/")} | ${x.pass?"PASS":"FAIL"} |`),"","## Limitations",...report.limitations.map(x=>"- "+x)];
await fs.writeFile("artifacts/eight-country-validation/eight-country-90day-validation.md",lines.join("\n"));
console.log(lines.join("\n"));
if(!report.allPass)process.exitCode=1;
