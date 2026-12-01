import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const base=path.join(root,"public/data/long-range/analog-daily-history");
const forecast=JSON.parse(await fs.readFile(path.join(root,"public/data/long-range/asia-eight-country-90-day-v1.json"),"utf8"));
const manifest=JSON.parse(await fs.readFile(path.join(base,"manifest.json"),"utf8"));
const assert=(v,m)=>{if(!v)throw Error(m)};
const parts=s=>{const m=/^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(s??"");return m?{y:+m[1],m:+m[2],d:+m[3]}:null};
const date=(y,m,d)=>new Date(Date.UTC(y,m-1,d)).toISOString().slice(0,10);
const pct=(n,d)=>d?+(n/d*100).toFixed(2):null;
function analog(daily,index,month,firstDay){
 const md=[0,1,2].map(i=>date(2000,month,firstDay+i).slice(5));
 const years=[...new Set(daily.time.map(x=>x.slice(0,4)))];
 const c={dry:0,mixed:0,wet:0,freeze:0,total:0},rain=[];
 for(const y of years){
  const ds=md.map(x=>y+"-"+x); if(ds.some(x=>!index.has(x)))continue;
  const ix=ds.map(x=>index.get(x)), p=ix.map(i=>daily.precipitationMm[i]), t=ix.map(i=>daily.temperatureMinC[i]);
  if([...p,...t].some(x=>typeof x!=="number"||!Number.isFinite(x)))continue;
  c.total++;rain.push(p.reduce((a,b)=>a+b,0));
  if(t.some(x=>x<0))c.freeze++;
  else {const wet=p.filter(x=>x>=1).length;if(!wet)c.dry++;else if(wet===3)c.wet++;else c.mixed++;}
 }
 return {sampleYears:c.total,dryPct:pct(c.dry,c.total),mixedPct:pct(c.mixed,c.total),wetPct:pct(c.wet,c.total),freezeAffectedPct:pct(c.freeze,c.total),
  meanThreeDayRainfallMm:rain.length?+(rain.reduce((a,b)=>a+b,0)/rain.length).toFixed(2):null};
}
function baseline(daily,index,month){
 const last=new Date(Date.UTC(2000,month,0)).getUTCDate(),rows=[];
 for(let d=1;d<=last-2;d++){const a=analog(daily,index,month,d);if(a.sampleYears)rows.push({firstGolfDay:d,...a});}
 const total=rows.reduce((s,r)=>s+r.sampleYears,0);
 const avg=k=>total?+((rows.reduce((s,r)=>s+(r[k]??0)*r.sampleYears/100,0)/total)*100).toFixed(2):null;
 const sorted=rows.map(r=>r.dryPct).filter(Number.isFinite).sort((a,b)=>a-b);
 const frozen=rows.map(r=>r.freezeAffectedPct).filter(Number.isFinite).sort((a,b)=>a-b);
 return {candidateDatePatterns:rows.length,historicalSamples:total,dryPct:avg("dryPct"),mixedPct:avg("mixedPct"),wetPct:avg("wetPct"),freezeAffectedPct:avg("freezeAffectedPct"),
  bestDryPatternPct:sorted.at(-1)??null,medianDryPatternPct:sorted.length?sorted[Math.floor((sorted.length-1)/2)]:null,bestFreezePatternPct:frozen[0]??null,patterns:rows};
}
assert(forecast.recordType==="asia-eight-country-90-day-daily-forecast","forecast snapshot type mismatch");
assert(manifest.referencePeriod==="1991-2020"&&manifest.model==="ERA5 reanalysis","history manifest mismatch");
const recs=new Map(forecast.tripRecommendations.results.map(x=>[x.regionId,x])),regions=[],errors=[];
for(const id of manifest.completedRegionIds.filter(x=>x.startsWith("JP-"))){
 try{
  const a=JSON.parse(await fs.readFile(path.join(base,id+".json"),"utf8"));assert(a.quality?.dateAxisComplete,"archive incomplete "+id);
  const daily=a.daily,index=new Map(daily.time.map((x,i)=>[x,i])),rec=recs.get(id);assert(rec?.status==="ready","recommendation absent "+id);
  const months=[],horizons={"D17-D45":[],"D46-D90":[],"cross-boundary":[]};
  for(const [monthKey,windows] of Object.entries(rec.monthlyTop3??{})){
   const mm=+monthKey.slice(5,7),b=baseline(daily,index,mm),top3=[];
   for(const w of windows){
    assert(w.golfDates?.length===3&&w.golfDates.every(x=>x.startsWith(monthKey)),"bad month attribution "+id+" "+monthKey);
    const d=Number(w.golfDates[0].slice(8,10)),h=analog(daily,index,mm,d),leads=w.golfDates.map(x=>Math.round((Date.parse(x+"T00:00:00Z")-Date.parse(rec.asOf+"T00:00:00Z"))/86400000));
    const band=Math.max(...leads)<=45?"D17-D45":Math.min(...leads)>=46?"D46-D90":"cross-boundary";
    const row={rank:w.rank,startDate:w.startDate,golfDates:w.golfDates,endDate:w.endDate,leadDays:leads,horizon:band,
     forecastRankingScore:w.rankingScore,forecastGolfRiskIndex:w.golfRiskIndex,forecastConfidence:w.confidence,
     historicalSameCalendarDates:h,
     deltaVsMonthBaseline:{dryPctPoints:h.dryPct==null||b.dryPct==null?null:+(h.dryPct-b.dryPct).toFixed(2),
      wetPctPoints:h.wetPct==null||b.wetPct==null?null:+(h.wetPct-b.wetPct).toFixed(2),
      freezePctPoints:h.freezeAffectedPct==null||b.freezeAffectedPct==null?null:+(h.freezeAffectedPct-b.freezeAffectedPct).toFixed(2)},
     climatologicalPosition:{dryPatternRankAmongMonthDates:1+b.patterns.filter(x=>x.dryPct>(h.dryPct??-1)).length,candidateMonthDatePatterns:b.candidateDatePatterns},historicalFlags:{freezeRiskAtLeast50Pct:(h.freezeAffectedPct??0)>=50,freezeRiskAtLeast80Pct:(h.freezeAffectedPct??0)>=80,dryBelowMonthlyBaseline:h.dryPct!=null&&b.dryPct!=null&&h.dryPct<b.dryPct}};
    top3.push(row);horizons[band].push(row);
   }
   months.push({month:monthKey,baseline:{candidateDatePatterns:b.candidateDatePatterns,historicalSamples:b.historicalSamples,dryPct:b.dryPct,mixedPct:b.mixedPct,wetPct:b.wetPct,freezeAffectedPct:b.freezeAffectedPct,
    bestDryPatternPct:b.bestDryPatternPct,medianDryPatternPct:b.medianDryPatternPct,bestFreezePatternPct:b.bestFreezePatternPct},top3});
  }
  regions.push({regionId:id,countryCode:a.countryCode,monthCount:months.length,months,
   horizonSummary:Object.fromEntries(Object.entries(horizons).map(([k,rs])=>[k,{recommendations:rs.length,
    meanHistoricalDryPct:rs.length?+(rs.reduce((s,x)=>s+(x.historicalSameCalendarDates.dryPct??0),0)/rs.length).toFixed(2):null,
    meanHistoricalWetPct:rs.length?+(rs.reduce((s,x)=>s+(x.historicalSameCalendarDates.wetPct??0),0)/rs.length).toFixed(2):null,
    meanHistoricalFreezePct:rs.length?+(rs.reduce((s,x)=>s+(x.historicalSameCalendarDates.freezeAffectedPct??0),0)/rs.length).toFixed(2):null}]))});
 }catch(e){errors.push({regionId:id,error:e.message});}
}
assert(!errors.length,"shadow audit errors: "+JSON.stringify(errors));
const candidates=regions.flatMap(r=>r.months.flatMap(m=>m.top3)),horizonSummary={};
for(const h of ["D17-D45","D46-D90","cross-boundary"]){const rs=candidates.filter(x=>x.horizon===h);horizonSummary[h]={recommendations:rs.length,
 meanHistoricalDryPct:rs.length?+(rs.reduce((s,x)=>s+(x.historicalSameCalendarDates.dryPct??0),0)/rs.length).toFixed(2):null,
 meanHistoricalWetPct:rs.length?+(rs.reduce((s,x)=>s+(x.historicalSameCalendarDates.wetPct??0),0)/rs.length).toFixed(2):null,
 meanHistoricalFreezePct:rs.length?+(rs.reduce((s,x)=>s+(x.historicalSameCalendarDates.freezeAffectedPct??0),0)/rs.length).toFixed(2):null};}
const report={schemaVersion:1,auditType:"japan-monthly-top3-historical-climatology-shadow-audit",generatedAt:new Date().toISOString(),
 forecast:{generatedAt:forecast.generatedAt,referenceDate:forecast.referenceDate,recommendationModel:forecast.tripRecommendations.model},
 history:{provider:manifest.provider,model:manifest.model,referencePeriod:manifest.referencePeriod,completedJapanRegions:regions.length},
 method:{tripShape:"5-days-4-nights; days 2-4 golf",comparison:"match future golf month/day triplets against the same calendar dates in each 1991-2020 historical year",
 rainThresholdMmPerDay:1,japanFreezeRule:"any golf day Tmin below 0C is freeze-affected",monthlyComparator:"all possible three-consecutive-golf-day date patterns fully inside the same month",
 rankInterpretation:"descriptive climatological position only; not forecast skill or future probability",snowAssessment:"not in historical archive; forecast-side snow exclusion remains separate",rankingWeightsChanged:false},
 coverage:{completedJapanRegions:regions.length,recommendedWindows:candidates.length,regionsWithRecommendations:regions.filter(r=>r.months.some(m=>m.top3.length)).length,monthsCompared:regions.reduce((s,r)=>s+r.monthCount,0)},
 horizonSummary,regions};
const out=path.join(root,"artifacts/top3-historical-shadow-audit");await fs.mkdir(out,{recursive:true});
await fs.writeFile(path.join(out,"report.json"),JSON.stringify(report,null,2)+String.fromCharCode(10));
console.log(JSON.stringify({auditType:report.auditType,coverage:report.coverage,horizonSummary,output:"artifacts/top3-historical-shadow-audit/report.json",
 limitations:["Only completed Japan archives are audited.","ERA5 is reanalysis, not independent station observations.","Same-calendar-date analogs are climate comparisons, not D17-D90 forecast verification."]},null,2));
