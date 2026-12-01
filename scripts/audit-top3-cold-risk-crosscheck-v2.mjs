import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const dataDir=path.join(root,"public/data/long-range");
const forecast=JSON.parse(await fs.readFile(path.join(dataDir,"asia-eight-country-90-day-v1.json"),"utf8"));
const manifest=JSON.parse(await fs.readFile(path.join(dataDir,"analog-daily-history/manifest.json"),"utf8"));
const outDir=path.join(root,"artifacts/top3-cold-risk-crosscheck-v2");
const assert=(v,m)=>{if(!v)throw Error(m)};
const finite=v=>typeof v==="number"&&Number.isFinite(v);
const pct=(n,d)=>d?+(n/d*100).toFixed(2):null;
const dayDiff=(a,b)=>Math.round((Date.parse(a+"T12:00:00Z")-Date.parse(b+"T12:00:00Z"))/86400000);
function weeklyForDate(rows,date){
 const list=Array.isArray(rows)?rows:[];
 const matches=list.filter(x=>{
  const from=x.validFrom??x.startDate??x.date, to=x.validTo??x.endDate??x.date;
  return typeof from==="string"&&typeof to==="string"&&from<=date&&date<=to;
 });
 if(matches.length)return matches[matches.length-1];
 return list.filter(x=>{
  const to=x.validTo??x.endDate??x.date;
  return typeof to==="string"&&to<date&&dayDiff(date,to)<=7;
 }).sort((a,b)=>(b.validTo??b.endDate??b.date).localeCompare(a.validTo??a.endDate??a.date))[0]??null;
}
function monthlyForDate(rows,date){
 return (Array.isArray(rows)?rows:[]).filter(x=>x.month===date.slice(0,7)||x.date?.slice?.(0,7)===date.slice(0,7)).at(-1)??null;
}
function selectedSignal(region,date,lead){
 const weekly=weeklyForDate(region.weeklySignals,date),monthly=monthlyForDate(region.monthlySignals,date);
 if(lead>=17&&lead<=41)return {source:"EC46",signal:weekly,weekly,monthly:null};
 if(lead>=46&&lead<=90)return {source:"SEAS5",signal:monthly,weekly:null,monthly};
 const ww=({42:1,43:.75,44:.5,45:.25})[lead], mw=1-ww;
 const blended={};
 for(const key of ["temperatureAnomalyC","wetDayFrequencyAnomalyPp","precipitationEfi"]){
  if(finite(weekly?.[key])&&finite(monthly?.[key]))blended[key]=weekly[key]*ww+monthly[key]*mw;
  else if(finite(weekly?.[key]))blended[key]=weekly[key];
  else if(finite(monthly?.[key]))blended[key]=monthly[key];
 }
 return {source:weekly&&monthly?"EC46+SEAS5":weekly?"EC46 only":monthly?"SEAS5 only":"missing",signal:Object.keys(blended).length?blended:null,weekly,monthly,blendWeights:{ec46:ww,seas5:mw}};
}
function historicalTriplet(archive,firstDate){
 const mmdd=[0,1,2].map(i=>{
  const d=new Date(Date.parse(firstDate+"T12:00:00Z")+i*86400000);
  return d.toISOString().slice(5,10);
 });
 if(mmdd.some(x=>x.slice(0,2)!==firstDate.slice(5,7)))return {sampleYears:0,freezeAffectedPct:null};
 const index=new Map(archive.daily.time.map((d,i)=>[d,i]));
 const years=[...new Set(archive.daily.time.map(d=>d.slice(0,4)))];
 let total=0,freeze=0;
 for(const year of years){
  const dates=mmdd.map(x=>year+"-"+x);
  if(dates.some(d=>!index.has(d)))continue;
  const mins=dates.map(d=>archive.daily.temperatureMinC[index.get(d)]);
  if(mins.some(v=>!finite(v)))continue;
  total++;
  if(mins.some(v=>v<0))freeze++;
 }
 return {sampleYears:total,freezeAffectedPct:pct(freeze,total)};
}
assert(forecast.recordType==="asia-eight-country-90-day-daily-forecast","forecast record type mismatch");
assert(manifest.referencePeriod==="1991-2020"&&manifest.model==="ERA5 reanalysis","history source mismatch");
const forecastRegions=new Map((forecast.forecast?.regionPlans??[]).map(x=>[x.regionId,x]));
const seasonalRegions=new Map((forecast.seasonalEvidence?.regions??[]).map(x=>[x.regionId,x]));
const recRegions=forecast.tripRecommendations?.results??[];
const completed=(manifest.completedRegionIds??[]).filter(id=>id.startsWith("JP-"));
const regions=[],errors=[];
for(const id of completed){
 try{
  const archive=JSON.parse(await fs.readFile(path.join(dataDir,"analog-daily-history",id+".json"),"utf8"));
  const regionPlan=forecastRegions.get(id),seasonal=seasonalRegions.get(id);
  assert(regionPlan&&seasonal,"forecast or seasonal evidence missing for "+id);
  const rec=recRegions.find(x=>x.regionId===id);assert(rec,"recommendation missing "+id);
  const records=new Map((regionPlan.records??[]).map(x=>[x.dateLocal,x]));
  const months=[];
  for(const [month,windows] of Object.entries(rec.monthlyTop3??{})){
   const rows=[];
   for(const w of windows){
    const golfDays=w.golfDates.map(date=>{
     const record=records.get(date);assert(record,"forecast daily record missing "+id+" "+date);
     const selected=selectedSignal(seasonal,date,record.leadDay);
     const min=record.weather?.temperatureMinEstimateC??null;
     const range=record.uncertainty?.temperatureLowRangeC??null;
     const anomaly=selected.signal?.temperatureAnomalyC??null;
     return {
      date,leadDay:record.leadDay,horizonBand:record.horizonBand,
      modelSource:selected.source,temperatureAnomalyC:finite(anomaly)?anomaly:null,
      weeklyTemperatureAnomalyC:finite(selected.weekly?.temperatureAnomalyC)?selected.weekly.temperatureAnomalyC:null,
      monthlyTemperatureAnomalyC:finite(selected.monthly?.temperatureAnomalyC)?selected.monthly.temperatureAnomalyC:null,
      minTemperatureEstimateC:finite(min)?min:null,
      lowTemperatureUncertaintyRangeC:Array.isArray(range)?range:null,
      confidence:record.confidenceByVariable?.temperature??"unavailable",
      recordStatus:record.status,missingInputs:record.missingInputs??[],
      hardNoPlay:finite(min)&&min<0,
      uncertaintyCrossesZero:Array.isArray(range)&&finite(range[0])&&finite(range[1])&&range[0]<0&&range[1]>=0,
      temperatureSignalMissing:!finite(anomaly),
      colderThanNormalSignal:finite(anomaly)&&anomaly<=-1.5
     };
    });
    const hist=historicalTriplet(archive,w.golfDates[0]);
    const temps=golfDays.map(x=>x.minTemperatureEstimateC).filter(finite);
    const allThreeTempAvailable=temps.length===3;
    const forecastAnyBelowZero=golfDays.some(x=>x.hardNoPlay);
    const anySignalMissing=golfDays.some(x=>x.temperatureSignalMissing);
    const uncertaintyCrossesZero=golfDays.some(x=>x.uncertaintyCrossesZero);
    rows.push({
     rank:w.rank,startDate:w.startDate,golfDates:w.golfDates,endDate:w.endDate,
     horizon:w.golfDates.map(date=>records.get(date).horizonBand).join("|"),
     rankingScore:w.rankingScore,golfRiskIndex:w.golfRiskIndex,confidence:w.confidence,
     historicalSameDateTriplet:hist,golfDays,
     diagnostics:{
      allThreeTemperatureEstimatesAvailable:allThreeTempAvailable,
      forecastAnyBelowZero,anyTemperatureSignalMissing:anySignalMissing,
      uncertaintyRangeCrossesZero:uncertaintyCrossesZero,
      historicalFreezeRiskAtLeast50Pct:(hist.freezeAffectedPct??0)>=50,
      historicalFreezeRiskAtLeast80Pct:(hist.freezeAffectedPct??0)>=80,
      historicalHighFreezeButForecastAllEstimatesNonnegative:(hist.freezeAffectedPct??0)>=50&&allThreeTempAvailable&&!forecastAnyBelowZero,
      allThreeAnomaliesColderThanNormal:golfDays.every(x=>x.colderThanNormalSignal)
     }
    });
   }
   months.push({month,top3:rows});
  }
  regions.push({regionId:id,monthCount:months.length,months});
 }catch(e){errors.push({regionId:id,error:e.message});}
}
assert(!errors.length,"cold cross-check failed: "+JSON.stringify(errors));
const all=regions.flatMap(r=>r.months.flatMap(m=>m.top3));
const days=all.flatMap(w=>w.golfDays);
const summarize=(rows)=>({
 recommendations:rows.length,
 anyForecastBelowZero:rows.filter(w=>w.diagnostics.forecastAnyBelowZero).length,
 historicalFreezeRiskAtLeast50Pct:rows.filter(w=>w.diagnostics.historicalFreezeRiskAtLeast50Pct).length,
 historicalFreezeRiskAtLeast80Pct:rows.filter(w=>w.diagnostics.historicalFreezeRiskAtLeast80Pct).length,
 historicalHighFreezeButForecastNonnegative:rows.filter(w=>w.diagnostics.historicalHighFreezeButForecastAllEstimatesNonnegative).length,
 anyMissingTemperatureSignal:rows.filter(w=>w.diagnostics.anyTemperatureSignalMissing).length,
 uncertaintyCrossesZero:rows.filter(w=>w.diagnostics.uncertaintyRangeCrossesZero).length
});
const byHorizon={};
for(const h of ["D17-D41","D42-D45-BRIDGE","D46-D90"]){
 const selected=all.filter(w=>w.golfDays.some(d=>d.horizonBand===h));
 byHorizon[h]=summarize(selected);
}
const report={
 schemaVersion:1,auditType:"japan-top3-cold-risk-forecast-signal-crosscheck-v2",generatedAt:new Date().toISOString(),
 forecast:{generatedAt:forecast.generatedAt,referenceDate:forecast.referenceDate,engineId:forecast.forecast.engineId},
 history:{provider:manifest.provider,model:manifest.model,referencePeriod:manifest.referencePeriod,completedJapanRegions:regions.length},
 method:{
  hardNoPlayRule:"JP/KR daily estimated minimum temperature below 0C; this audit checks whether any published Top 3 window violates the existing hard filter",
  signalMapping:"D17-D41 EC46 weekly; D42-D45 weighted EC46/SEAS5 bridge; D46-D90 SEAS5 monthly",
  anomalyThresholdC:-1.5,
  uncertaintyInterpretation:"uncalibrated indication range only; crossing zero is a caution flag, not a hard no-play determination",
  historicalComparison:"same calendar month/day triplet across 1991-2020 ERA5 daily archive",
  noChanges:{rankingWeights:false,productionUi:false,productionDeployment:false}
 },
 coverage:{japanRegions:regions.length,recommendationWindows:all.length,golfDayRecords:days.length},
 overall:summarize(all),byHorizon,regions,
 limitations:[
  "Only 30 completed Japan regional archives are covered; no inference to Korea or the other six countries.",
  "ERA5 reanalysis is not independent station observation data.",
  "EC46/SEAS5 anomaly signals are broad weekly/monthly signals, not deterministic daily minimum-temperature forecasts.",
  "Temperature uncertainty ranges are not calibrated probabilities.",
  "A historical freeze frequency is a climate warning, not a future forecast probability."
 ]
};
await fs.mkdir(outDir,{recursive:true});
await fs.writeFile(path.join(outDir,"report.json"),JSON.stringify(report,null,2)+String.fromCharCode(10));
console.log(JSON.stringify({auditType:report.auditType,coverage:report.coverage,overall:report.overall,byHorizon,
 output:"artifacts/top3-cold-risk-crosscheck-v2/report.json",errors:errors.length},null,2));
