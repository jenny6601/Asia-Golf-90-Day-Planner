import fs from "node:fs/promises";
import {execFileSync} from "node:child_process";
const ROOT=new URL("../",import.meta.url);
const DATA=new URL("../public/data/long-range/",import.meta.url);
const CHECK=new URL("../public/data/long-range/era5-snow-checkpoints/",import.meta.url);
const CHECK_PATH="public/data/long-range/era5-snow-checkpoints";
const OUT=new URL("era5-1991-2020-snow-normals.json",DATA);
const BRANCH="phase1-station-independent-multisource";
const BATCH=8;
const PERIODS=Array.from({length:6},(_,i)=>({start:1991+i*5,end:1995+i*5}));
const [courses,registry]=await Promise.all([
 fs.readFile(new URL("../config/global/courses.json",import.meta.url),"utf8").then(JSON.parse),
 fs.readFile(new URL("../config/global/weather-subregions.json",import.meta.url),"utf8").then(JSON.parse)
]);
const allowed=["JP","KR"];
if(!allowed.every(code=>registry.countries.some(x=>x.countryCode===code)))throw Error("Japan and Korea region definitions are required");
const byCourse=new Map(courses.map(x=>[x.id,x]));
const regions=registry.countries.flatMap(c=>c.subregions.map(r=>{
 const p=r.candidateCoordinates,course=byCourse.get(r.representativeCourseId);
 if(!course||!Number.isFinite(p?.latitude)||!Number.isFinite(p?.longitude)||!p?.timezone)throw Error("Invalid region coordinates "+r.id);
 return {id:r.id,countryCode:c.countryCode,label:r.label||r.subregion,latitude:p.latitude,longitude:p.longitude,timezone:p.timezone};
})).filter(x=>allowed.includes(x.countryCode));
if(regions.length!==43||new Set(regions.map(x=>x.id)).size!==43)throw Error("Expected 43 unique Japan-Korea regions");
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const dayNo=s=>{if(s.slice(5,10)==="02-29")return null;return Math.floor((Date.UTC(2001,+s.slice(5,7)-1,+s.slice(8,10))-Date.UTC(2001,0,1))/86400000)+1};
const dist=(a,b)=>Math.min(Math.abs(a-b),365-Math.abs(a-b));
const avg=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
const save=async(index,records)=>{
 await fs.mkdir(CHECK,{recursive:true});
 const payload={schemaVersion:1,provider:"Open-Meteo Historical Weather API",model:"ERA5 reanalysis",referencePeriod:"1991-2020",batchIndex:index,regionIds:records.map(x=>x.id),regions:Object.fromEntries(records.map(x=>[x.id,x]))};
 const file=new URL("batch-"+String(index+1).padStart(2,"0")+".json",CHECK);
 const tmp=new URL(file.href+".tmp");
 await fs.writeFile(tmp,JSON.stringify(payload));await fs.rename(tmp,file);
 if(process.env.GITHUB_ACTIONS==="true"){
  execFileSync("git",["add",CHECK_PATH+"/batch-"+String(index+1).padStart(2,"0")+".json"]);
  try{execFileSync("git",["commit","-m","Save ERA5 snow checkpoint "+(index+1)+"/10"]);}catch(e){if(!String(e.message).includes("exit code 1"))throw e}
  execFileSync("git",["pull","--rebase","origin",BRANCH],{stdio:"inherit"});
  execFileSync("git",["push","origin",BRANCH],{stdio:"inherit"});
 }
 console.log("Saved validated snow batch",index+1,"/10");
};
const done={};
for(let offset=0;offset<regions.length;offset+=BATCH){
 const index=offset/BATCH,batch=regions.slice(offset,offset+BATCH);
 const file=new URL("batch-"+String(index+1).padStart(2,"0")+".json",CHECK);
 try{
  const cached=JSON.parse(await fs.readFile(file,"utf8"));
  if(cached.schemaVersion===1&&cached.referencePeriod==="1991-2020"&&cached.regionIds.length===batch.length&&batch.every(r=>cached.regions?.[r.id]?.daily?.length===365)){
   Object.assign(done,cached.regions);console.log("Resume validated snow batch",index+1);continue;
  }
 }catch(e){if(e.code!=="ENOENT")console.warn("Rebuild invalid checkpoint",index+1,e.message)}
 const raw=batch.map(()=>[]);
 for(const period of PERIODS){
  const q=new URLSearchParams({
   latitude:batch.map(x=>x.latitude).join(","),longitude:batch.map(x=>x.longitude).join(","),
   start_date:period.start+"-01-01",end_date:period.end+"-12-31",daily:"snowfall_sum",
   timezone:batch.map(x=>x.timezone).join(","),precipitation_unit:"mm",models:"era5"
  });
  let payloads=null,last=null;
  for(let attempt=0;attempt<6;attempt++){
   try{
    const response=await fetch("https://archive-api.open-meteo.com/v1/archive?"+q);
    if(!response.ok)throw Error("ERA5 snow HTTP "+response.status);
    const json=await response.json();payloads=Array.isArray(json)?json:[json];
    if(payloads.length!==batch.length)throw Error("ERA5 snow location count mismatch");
    const days=(Date.UTC(period.end+1,0,1)-Date.UTC(period.start,0,1))/86400000;
    if(payloads.some(x=>!Array.isArray(x.daily?.time)||!Array.isArray(x.daily?.snowfall_sum)||x.daily.time.length!==days||x.daily.snowfall_sum.length!==days))throw Error("ERA5 snowfall daily data incomplete");
    break;
   }catch(e){last=e;console.warn("Retry",period.start,attempt+1,e.message);if(attempt<5)await wait(Math.min(60000,5000*2**attempt))}
  }
  if(!payloads)throw last||Error("ERA5 snow fetch failed");
  for(let i=0;i<batch.length;i++)for(let k=0;k<payloads[i].daily.time.length;k++){
   const value=payloads[i].daily.snowfall_sum[k];
   if(Number.isFinite(value))raw[i].push({date:payloads[i].daily.time[k],value});
  }
  console.log("ERA5 snowfall period completed",period.start,period.end,batch.map(x=>x.id).join(","));
  await wait(1200);
 }
 const built=batch.map((region,i)=>{
  const daily=Array.from({length:365},(_,idx)=>{
   const target=idx+1,values=[];
   for(const row of raw[i]){const n=dayNo(row.date);if(n!==null&&dist(n,target)<=15)values.push(row.value)}
   const valid=values.filter(Number.isFinite),snowDays=valid.filter(x=>x>=0.1).length;
   return {dayOfYear:target,sampleDays:valid.length,snowfallMeanCm:avg(valid),snowfallDayFrequency:valid.length?snowDays/valid.length*100:null};
  });
  if(daily.some(x=>x.sampleDays<1||x.sampleDays>930))throw Error("Snow climatology sample validation failed "+region.id);
  return {...region,status:"complete",daily};
 });
 for(const region of built)done[region.id]=region;
 await save(index,built);
}
if(Object.keys(done).length!==43)throw Error("Final Japan-Korea snow region count mismatch");
const output={schemaVersion:1,provider:"Open-Meteo Historical Weather API",model:"ERA5 reanalysis",referencePeriod:"1991-2020",generatedAt:new Date().toISOString(),snowfallDayThresholdCm:0.1,regionCount:43,regions:done};
await fs.mkdir(DATA,{recursive:true});const tmp=new URL(OUT.href+".tmp");await fs.writeFile(tmp,JSON.stringify(output));await fs.rename(tmp,OUT);
const check=JSON.parse(await fs.readFile(OUT,"utf8"));
if(check.regionCount!==43||Object.keys(check.regions).length!==43||regions.some(r=>check.regions[r.id]?.daily?.length!==365))throw Error("Final Japan-Korea snowfall dataset failed validation");
console.log("SUCCESS: ERA5 1991-2020 snowfall normals validated for 43 Japan-Korea regions × 365 days");
