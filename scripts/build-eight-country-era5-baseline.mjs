import fs from "node:fs/promises";
import { execFileSync } from "node:child_process";

const ROOT=new URL("../",import.meta.url);
const DATA_DIR=new URL("../public/data/long-range/",import.meta.url);
const CHECKPOINT_DIR=new URL("../public/data/long-range/era5-checkpoints/",import.meta.url);
const FINAL_URL=new URL("../public/data/long-range/era5-1991-2020-normals.json",import.meta.url);
const FINAL_PATH="public/data/long-range/era5-1991-2020-normals.json";
const CHECKPOINT_PATH="public/data/long-range/era5-checkpoints";
const BRANCH="asia-eight-country-shared-engine";
const BATCH_SIZE=10;
const REQUEST_GROUP_SIZE=2;
const [courses,registry]=await Promise.all([
  fs.readFile(new URL("../config/global/courses.json",import.meta.url),"utf8").then(JSON.parse),
  fs.readFile(new URL("../config/global/weather-subregions.json",import.meta.url),"utf8").then(JSON.parse)
]);
const byCourse=new Map(courses.map(course=>[course.id,course]));
const EXPECTED_COUNTRIES=["JP","KR","CN","VN","TH","MY","SG","ID"];
const actualCountries=registry.countries.map(country=>country.countryCode).sort();
if(registry.countries.length!==8||JSON.stringify(actualCountries)!==JSON.stringify([...EXPECTED_COUNTRIES].sort()))
  throw new Error("Expected exactly the eight supported Asia Golf countries");
const regions=registry.countries.flatMap(country=>(country.subregions||[]).map(region=>{
  const course=byCourse.get(region.representativeCourseId);
  if(!course||!Number.isFinite(region.candidateCoordinates?.latitude)||!Number.isFinite(region.candidateCoordinates?.longitude)||!region.candidateCoordinates?.timezone)throw new Error("Invalid representative point: "+region.id);
  return {id:region.id,countryCode:country.countryCode,label:region.label||region.subregion,latitude:region.candidateCoordinates.latitude,longitude:region.candidateCoordinates.longitude,timezone:region.candidateCoordinates.timezone};
}));
if(regions.length!==80||new Set(regions.map(x=>x.id)).size!==80)throw new Error("Expected exactly 80 unique regional points");
if(regions.some(region=>!EXPECTED_COUNTRIES.includes(region.countryCode)))
  throw new Error("ERA5 regions contain a country outside the eight-country scope");

const START="1991-01-01",END="2020-12-31";
const DAILY="temperature_2m_max,temperature_2m_min,dew_point_2m_mean,relative_humidity_2m_mean,wind_speed_10m_mean,precipitation_sum";
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const batchName=index=>"batch-"+String(index+1).padStart(2,"0")+".json";
const partialName=(index,part)=>"batch-"+String(index+1).padStart(2,"0")+"-part-"+String(part+1).padStart(2,"0")+".json";
const partialUrl=(index,part)=>new URL(partialName(index,part),CHECKPOINT_DIR);
const partialPath=(index,part)=>CHECKPOINT_PATH+"/"+partialName(index,part);
const regionPartialName=(index,regionIndex)=>"batch-"+String(index+1).padStart(2,"0")+"-region-"+String(regionIndex+1).padStart(2,"0")+".json";
const regionPartialUrl=(index,regionIndex)=>new URL(regionPartialName(index,regionIndex),CHECKPOINT_DIR);
const regionPartialPath=(index,regionIndex)=>CHECKPOINT_PATH+"/"+regionPartialName(index,regionIndex);
const batchPath=index=>CHECKPOINT_PATH+"/"+batchName(index);
const batchUrl=index=>new URL(batchName(index),CHECKPOINT_DIR);
const finiteOrNull=value=>value===null||Number.isFinite(value);

function validateRegion(region,expected){
  if(!region||region.id!==expected.id||region.status!=="complete"||!Array.isArray(region.daily)||region.daily.length!==365)throw new Error("Invalid checkpoint region structure: "+expected.id);
  for(let i=0;i<365;i++){
    const day=region.daily[i];
    if(day?.dayOfYear!==i+1)throw new Error("Invalid day-of-year sequence: "+expected.id+" day "+(i+1));
    for(const key of ["rainFrequency","rainMean","rainP10","rainP50","rainP90","highMean","lowMean","highP90","lowP10"])
      if(!finiteOrNull(day[key]))throw new Error("Invalid numeric field "+key+": "+expected.id+" day "+(i+1));
    for(const key of ["rain","high","low"]){
      const n=day.sampleDays?.[key];
      if(!Number.isInteger(n)||n<1||n>930)throw new Error("Invalid sample count "+key+": "+expected.id+" day "+(i+1));
    }
    if(!Number.isFinite(day.rainSampleYears)||day.rainSampleYears<1||day.rainSampleYears>30||
       !Number.isFinite(day.temperatureSampleYears)||day.temperatureSampleYears<1||day.temperatureSampleYears>30)
      throw new Error("Invalid sample-year count: "+expected.id+" day "+(i+1));
  }
  return true;
}
function validateCheckpoint(checkpoint,index,batch){
  if(checkpoint?.schemaVersion!==1||checkpoint?.referencePeriod!=="1991-2020"||checkpoint?.batchIndex!==index||
     !Array.isArray(checkpoint.regionIds)||checkpoint.regionIds.length!==batch.length||
     !checkpoint.regions||Object.keys(checkpoint.regions).length!==batch.length)
    throw new Error("Checkpoint metadata mismatch: "+batchName(index));
  for(let i=0;i<batch.length;i++){
    if(checkpoint.regionIds[i]!==batch[i].id)throw new Error("Checkpoint region order mismatch: "+batchName(index));
    validateRegion(checkpoint.regions[batch[i].id],batch[i]);
  }
  return checkpoint;
}
async function loadCheckpoint(index,batch){
  try{
    const checkpoint=JSON.parse(await fs.readFile(batchUrl(index),"utf8"));
    validateCheckpoint(checkpoint,index,batch);
    console.log("Validated saved checkpoint:",batchName(index),batch.map(x=>x.id).join(", "));
    return checkpoint;
  }catch(error){
    if(error.code!=="ENOENT")console.warn("Checkpoint invalid; this batch will be downloaded again:",batchName(index),error.message);
    return null;
  }
}
function validatePartial(checkpoint,index,partIndex,part){
  if(checkpoint?.schemaVersion!==1||checkpoint?.referencePeriod!=="1991-2020"||
     checkpoint?.batchIndex!==index||checkpoint?.partIndex!==partIndex||
     !Array.isArray(checkpoint.regionIds)||checkpoint.regionIds.length!==part.length||
     !checkpoint.regions||Object.keys(checkpoint.regions).length!==part.length)
    throw new Error("Partial checkpoint metadata mismatch: "+partialName(index,partIndex));
  for(let i=0;i<part.length;i++){
    if(checkpoint.regionIds[i]!==part[i].id)throw new Error("Partial checkpoint region order mismatch: "+partialName(index,partIndex));
    validateRegion(checkpoint.regions[part[i].id],part[i]);
  }
  return checkpoint;
}
async function loadPartial(index,partIndex,part){
  try{
    const checkpoint=JSON.parse(await fs.readFile(partialUrl(index,partIndex),"utf8"));
    validatePartial(checkpoint,index,partIndex,part);
    console.log("Validated saved partial:",partialName(index,partIndex));
    return checkpoint;
  }catch(error){
    if(error.code!=="ENOENT")console.warn("Partial checkpoint invalid; only this small group will be downloaded again:",partialName(index,partIndex),error.message);
    return null;
  }
}
async function savePartial(index,partIndex,part,partRegions){
  const checkpoint={schemaVersion:1,provider:"Open-Meteo Historical Weather API",model:"ERA5 reanalysis",referencePeriod:"1991-2020",batchIndex:index,partIndex,regionIds:part.map(x=>x.id),savedAt:new Date().toISOString(),regions:partRegions};
  validatePartial(checkpoint,index,partIndex,part);
  await fs.mkdir(CHECKPOINT_DIR,{recursive:true});
  const temp=new URL(partialName(index,partIndex)+".tmp",CHECKPOINT_DIR);
  await fs.writeFile(temp,JSON.stringify(checkpoint));
  await fs.rename(temp,partialUrl(index,partIndex));
  console.log("Partial checkpoint saved and validated:",partialName(index,partIndex));
  if(process.env.GITHUB_ACTIONS==="true"){
    execFileSync("git",["add",partialPath(index,partIndex)],{stdio:"inherit"});
    execFileSync("git",["commit","-m","Save ERA5 partial checkpoint "+(index+1)+"/8 group "+(partIndex+1)],{stdio:"inherit"});
    execFileSync("git",["push","origin",BRANCH],{stdio:"inherit"});
    console.log("Partial checkpoint committed to",BRANCH);
  }
}
async function loadRegionPartial(index,regionIndex,region){
  try{
    const checkpoint=JSON.parse(await fs.readFile(regionPartialUrl(index,regionIndex),"utf8"));
    if(checkpoint?.schemaVersion!==1||checkpoint?.referencePeriod!=="1991-2020"||
       checkpoint?.batchIndex!==index||checkpoint?.regionIndex!==regionIndex||
       checkpoint?.regionId!==region.id||!checkpoint.regions||Object.keys(checkpoint.regions).length!==1)
      throw new Error("Single-region checkpoint metadata mismatch");
    validateRegion(checkpoint.regions[region.id],region);
    console.log("Validated saved single-region checkpoint:",regionPartialName(index,regionIndex));
    return checkpoint;
  }catch(error){
    if(error.code!=="ENOENT")console.warn("Single-region checkpoint invalid; only this region will be downloaded again:",region.id,error.message);
    return null;
  }
}
async function saveRegionPartial(index,regionIndex,region,regionMap){
  const checkpoint={schemaVersion:1,provider:"Open-Meteo Historical Weather API",model:"ERA5 reanalysis",referencePeriod:"1991-2020",batchIndex:index,regionIndex,regionId:region.id,savedAt:new Date().toISOString(),regions:regionMap};
  validateRegion(regionMap[region.id],region);
  await fs.mkdir(CHECKPOINT_DIR,{recursive:true});
  const temp=new URL(regionPartialName(index,regionIndex)+".tmp",CHECKPOINT_DIR);
  await fs.writeFile(temp,JSON.stringify(checkpoint));
  await fs.rename(temp,regionPartialUrl(index,regionIndex));
  console.log("Single-region checkpoint saved and validated:",regionPartialName(index,regionIndex));
  if(process.env.GITHUB_ACTIONS==="true"){
    execFileSync("git",["add",regionPartialPath(index,regionIndex)],{stdio:"inherit"});
    execFileSync("git",["commit","-m","Save ERA5 region checkpoint "+(index+1)+"/8 "+region.id],{stdio:"inherit"});
    execFileSync("git",["push","origin",BRANCH],{stdio:"inherit"});
    console.log("Single-region checkpoint committed to",BRANCH);
  }
}
async function fetchRegionYearSegments(index,regionIndex,region){
  const keys=["time","temperature_2m_max","temperature_2m_min","dew_point_2m_mean","relative_humidity_2m_mean","wind_speed_10m_mean","precipitation_sum"];
  const merged=Object.fromEntries(keys.map(key=>[key,[]]));
  for(let year=1991;year<=2020;year++){
    const name="batch-"+String(index+1).padStart(2,"0")+"-region-"+String(regionIndex+1).padStart(2,"0")+"-year-"+year+".json";
    const url=new URL(name,CHECKPOINT_DIR);
    let segment=null;
    try{
      const saved=JSON.parse(await fs.readFile(url,"utf8"));
      if(saved?.schemaVersion===1&&saved.regionId===region.id&&saved.year===year&&saved.daily&&
         keys.every(key=>Array.isArray(saved.daily[key]))){
        const expectedDays=(Date.UTC(year+1,0,1)-Date.UTC(year,0,1))/86400000;
        if(saved.daily.time.length===expectedDays&&saved.daily.time[0]===year+"-01-01"&&saved.daily.time.at(-1)===year+"-12-31"&&
           keys.slice(1).every(key=>saved.daily[key].length===expectedDays)){
          segment=saved.daily;
          console.log("Skipping validated ERA5 yearly checkpoint:",region.id,year);
        }
      }
    }catch(error){if(error.code!=="ENOENT")console.warn("Year checkpoint will be refetched:",region.id,year,error.message);}
    if(!segment){
      const params=new URLSearchParams({
        latitude:String(region.latitude),longitude:String(region.longitude),
        start_date:year+"-01-01",end_date:year+"-12-31",daily:DAILY,
        timezone:region.timezone,temperature_unit:"celsius",wind_speed_unit:"ms",
        precipitation_unit:"mm",models:"era5"
      });
      const requestUrl="https://archive-api.open-meteo.com/v1/archive?"+params;
      let lastError=null;
      for(let attempt=0;attempt<6;attempt++){
        try{
          const response=await fetch(requestUrl,{signal:AbortSignal.timeout(60000)});
          if(!response.ok){
            const detail=(await response.text()).slice(0,200);
            if(response.status!==429&&response.status<500)throw new Error("ERA5 HTTP "+response.status+": "+detail);
            const retryAfter=Number(response.headers.get("retry-after"));
            lastError=new Error("ERA5 HTTP "+response.status);
            const delay=Number.isFinite(retryAfter)&&retryAfter>0?Math.min(60000,retryAfter*1000):Math.min(45000,5000*Math.pow(2,attempt));
            console.warn("ERA5 year",year,"HTTP",response.status,"retry in",delay,"ms");
            if(attempt<5)await sleep(delay+Math.floor(Math.random()*1500));
            continue;
          }
          const payload=await response.json();
          const item=Array.isArray(payload)?payload[0]:payload;
          const daily=item?.daily;
          const expectedDays=(Date.UTC(year+1,0,1)-Date.UTC(year,0,1))/86400000;
          if(!daily||!keys.every(key=>Array.isArray(daily[key])&&daily[key].length===expectedDays)||
             daily.time[0]!==year+"-01-01"||daily.time.at(-1)!==year+"-12-31")
            throw new Error("ERA5 yearly response validation failed for "+region.id+" "+year);
          segment=daily;
          break;
        }catch(error){
          lastError=error;
          if(error.message?.startsWith("ERA5 HTTP 4")&&!error.message.includes("429"))throw error;
          const delay=Math.min(45000,5000*Math.pow(2,attempt))+Math.floor(Math.random()*1500);
          console.warn("ERA5 year",year,"attempt",attempt+1,"failed:",error.cause?.code||error.message,"retry in",delay,"ms");
          if(attempt<5)await sleep(delay);
        }
      }
      if(!segment)throw new Error("ERA5 yearly retry limit exceeded: "+region.id+" "+year+"; "+(lastError?.cause?.code||lastError?.message||"unknown"));
      const saved={schemaVersion:1,regionId:region.id,year,daily:segment,savedAt:new Date().toISOString()};
      await fs.mkdir(CHECKPOINT_DIR,{recursive:true});
      const temp=new URL(name+".tmp",CHECKPOINT_DIR);
      await fs.writeFile(temp,JSON.stringify(saved));
      await fs.rename(temp,url);
      console.log("ERA5 yearly segment saved and validated:",region.id,year);
      if(process.env.GITHUB_ACTIONS==="true"){
        const repoPath=CHECKPOINT_PATH+"/"+name;
        execFileSync("git",["add",repoPath],{stdio:"inherit"});
        execFileSync("git",["commit","-m","Save ERA5 yearly segment "+region.id+" "+year],{stdio:"inherit"});
        execFileSync("git",["push","origin",BRANCH],{stdio:"inherit"});
        console.log("ERA5 yearly segment durably committed:",region.id,year);
      }
    }
    for(const key of keys)merged[key].push(...segment[key]);
    await sleep(1200);
  }
  const expectedTotal=10958;
  if(merged.time.length!==expectedTotal||merged.time[0]!=="1991-01-01"||merged.time.at(-1)!=="2020-12-31")
    throw new Error("Combined yearly ERA5 sequence invalid for "+region.id+": "+merged.time.length);
  for(const key of keys.slice(1))if(merged[key].length!==expectedTotal)throw new Error("Combined ERA5 field length mismatch: "+region.id+" "+key);
  console.log("All 30 yearly ERA5 segments combined:",region.id,merged.time.length);
  return [{daily:merged}];
}

async function saveCheckpoint(index,batch,batchRegions){
  const checkpoint={schemaVersion:1,provider:"Open-Meteo Historical Weather API",model:"ERA5 reanalysis",referencePeriod:"1991-2020",batchIndex:index,regionIds:batch.map(x=>x.id),savedAt:new Date().toISOString(),regions:batchRegions};
  validateCheckpoint(checkpoint,index,batch);
  await fs.mkdir(CHECKPOINT_DIR,{recursive:true});
  const temp=new URL(batchName(index)+".tmp",CHECKPOINT_DIR);
  await fs.writeFile(temp,JSON.stringify(checkpoint));
  await fs.rename(temp,batchUrl(index));
  console.log("Checkpoint saved and validated:",batchName(index));
  if(process.env.GITHUB_ACTIONS==="true"){
    execFileSync("git",["add",batchPath(index)],{stdio:"inherit"});
    try{execFileSync("git",["commit","-m","Save ERA5 checkpoint "+(index+1)+"/8"],{stdio:"inherit"});}
    catch(error){
      if(!String(error.message).includes("exit code 1"))throw error;
      console.log("No checkpoint file changes to commit.");
    }
    execFileSync("git",["push","origin",BRANCH],{stdio:"inherit"});
    console.log("Checkpoint committed to",BRANCH);
  }
}
async function fetchBatch(batch){
  // Split the 30-year archive request into six 5-year windows.
  // This avoids oversized/slow single requests and makes retries much cheaper.
  const periods=[];
  for(let year=1991;year<=2020;year+=5){
    periods.push({start:year+"-01-01",end:Math.min(year+4,2020)+"-12-31"});
  }
  const merged=batch.map(()=>({time:[],temperature_2m_max:[],temperature_2m_min:[],dew_point_2m_mean:[],relative_humidity_2m_mean:[],wind_speed_10m_mean:[],precipitation_sum:[]}));
  for(const period of periods){
    const q=new URLSearchParams({
      latitude:batch.map(x=>x.latitude).join(","),
      longitude:batch.map(x=>x.longitude).join(","),
      start_date:period.start,end_date:period.end,daily:DAILY,
      timezone:batch.map(x=>x.timezone).join(","),
      temperature_unit:"celsius",wind_speed_unit:"ms",precipitation_unit:"mm",models:"era5"
    });
    const url="https://archive-api.open-meteo.com/v1/archive?"+q;
    let payloads=null,lastError=null;
    for(let attempt=0;attempt<7;attempt++){
      try{
        const response=await fetch(url,{signal:AbortSignal.timeout(120000)});
        if(response.ok){
          const payload=await response.json();
          const items=Array.isArray(payload)?payload:[payload];
          if(items.length!==batch.length)throw new Error("ERA5 response count mismatch for "+period.start);
          payloads=items;
          break;
        }
        if(response.status!==429&&response.status<500)
          throw new Error("ERA5 HTTP "+response.status+" for "+period.start+": "+(await response.text()).slice(0,300));
        const retryAfter=Number(response.headers.get("retry-after"));
        lastError=new Error("ERA5 HTTP "+response.status+" for "+period.start);
        await sleep(Number.isFinite(retryAfter)&&retryAfter>0?retryAfter*1000:Math.min(120000,10000*Math.pow(2,attempt)));
      }catch(error){
        lastError=error;
        if(error.message?.startsWith("ERA5 HTTP ")&&!/429|5\d\d/.test(error.message))throw error;
        const delay=Math.min(60000,8000*Math.pow(2,attempt))+Math.floor(Math.random()*3000);
        console.warn("ERA5 period",period.start,period.end,"attempt",attempt+1,"failed:",error.cause?.code||error.message,"retry in",delay,"ms");
        if(attempt<6)await sleep(delay);
      }
    }
    if(!payloads)throw new Error("ERA5 5-year period retry limit exceeded: "+period.start+"–"+period.end+"; "+(lastError?.cause?.code||lastError?.message||"unknown"));
    for(let i=0;i<batch.length;i++){
      const daily=payloads[i]?.daily;
      if(!daily?.time?.length)throw new Error("Missing ERA5 daily data for "+batch[i].id+" in "+period.start);
      for(const key of ["time","temperature_2m_max","temperature_2m_min","dew_point_2m_mean","relative_humidity_2m_mean","wind_speed_10m_mean","precipitation_sum"]){
        const values=daily[key];
        if(!Array.isArray(values))throw new Error("Missing ERA5 field "+key+" for "+batch[i].id+" in "+period.start);
        merged[i][key].push(...values);
      }
    }
    console.log("ERA5 period completed:",period.start,"to",period.end,"for",batch.map(x=>x.id).join(", "));
    await sleep(1500);
  }
  return merged.map(daily=>({daily}));
}
const dayNumber=date=>{
  // ERA5 leap days are excluded so the 30-year climatology maps to
  // one consistent 365-day non-leap calendar without double-counting Mar 1.
  if(date.slice(5,10)==="02-29")return null;
  const m=Number(date.slice(5,7)),d=Number(date.slice(8,10));
  return Math.floor((Date.UTC(2001,m-1,d)-Date.UTC(2001,0,1))/86400000)+1;
};
const circular=(a,b)=>{const d=Math.abs(a-b);return Math.min(d,365-d);};
const avg=xs=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;
const quantile=(xs,q)=>{if(!xs.length)return null;const a=[...xs].sort((x,y)=>x-y),p=(a.length-1)*q,l=Math.floor(p),h=Math.ceil(p);return a[l]+(a[h]-a[l])*(p-l);};

function buildRegion(region,daily){
  if(!daily?.time?.length)throw new Error("Missing ERA5 daily data for "+region.id);
  const normals=[];
  for(let target=1;target<=365;target++){
    const values=[];
    for(let i=0;i<daily.time.length;i++){
      const seasonalDay=dayNumber(daily.time[i]);
      if(seasonalDay===null||circular(seasonalDay,target)>15)continue;
      values.push({rain:daily.precipitation_sum?.[i],high:daily.temperature_2m_max?.[i],low:daily.temperature_2m_min?.[i]});
    }
    const validRain=values.map(x=>x.rain).filter(Number.isFinite);
    const validHigh=values.map(x=>x.high).filter(Number.isFinite);
    const validLow=values.map(x=>x.low).filter(Number.isFinite);
    const wet=validRain.filter(x=>x>=1);
    normals.push({
      dayOfYear:target,sampleDays:{rain:validRain.length,high:validHigh.length,low:validLow.length},
      rainSampleYears:Math.min(30,Math.floor(validRain.length/30)),
      temperatureSampleYears:Math.min(30,Math.floor(Math.min(validHigh.length,validLow.length)/30)),
      rainFrequency:validRain.length?wet.length/validRain.length*100:null,
      rainMean:avg(validRain),rainP10:quantile(validRain,.1),rainP50:quantile(validRain,.5),rainP90:quantile(validRain,.9),
      highMean:avg(validHigh),lowMean:avg(validLow),highP90:quantile(validHigh,.9),lowP10:quantile(validLow,.1)
    });
  }
  const result={...region,status:"complete",daily:normals};
  validateRegion(result,region);
  return result;
}

const completed={};
for(let offset=0;offset<regions.length;offset+=BATCH_SIZE){
  const index=offset/BATCH_SIZE,batch=regions.slice(offset,offset+BATCH_SIZE);
  const saved=await loadCheckpoint(index,batch);
  if(saved){
    Object.assign(completed,saved.regions);
    console.log("Skipping previously completed batch",index+1,"of 8");
    continue;
  }
  console.log("Preparing ERA5 batch",index+1,"of 8:",batch.map(x=>x.id).join(", "));
  const batchRegions={};
  // Backward-compatible resume: keep valid two-region checkpoints already saved.
  // If a legacy pair is missing, download and checkpoint each region independently.
  for(let pairOffset=0,partIndex=0;pairOffset<batch.length;pairOffset+=2,partIndex++){
    const pair=batch.slice(pairOffset,pairOffset+2);
    const savedPair=await loadPartial(index,partIndex,pair);
    if(savedPair){
      Object.assign(batchRegions,savedPair.regions);
      console.log("Skipping previously completed ERA5 pair checkpoint",partIndex+1,"of",Math.ceil(batch.length/2));
      continue;
    }
    for(let j=0;j<pair.length;j++){
      const region=pair[j],regionIndex=pairOffset+j;
      const savedRegion=await loadRegionPartial(index,regionIndex,region);
      if(savedRegion){
        Object.assign(batchRegions,savedRegion.regions);
        console.log("Skipping previously completed single-region checkpoint:",region.id);
        continue;
      }
      console.log("Downloading ERA5 region independently:",region.id,"(batch",index+1,"region",regionIndex+1,"of",batch.length+")");
      const payloads=regionIndex>=8?await fetchRegionYearSegments(index,regionIndex,region):await fetchBatch([region]);
      const regionResult=buildRegion(region,payloads[0]?.daily);
      const regionMap={[region.id]:regionResult};
      await saveRegionPartial(index,regionIndex,region,regionMap);
      Object.assign(batchRegions,regionMap);
      console.log("ERA5 region durably checkpointed:",region.id,"; batch progress",Object.keys(batchRegions).length,"/",batch.length);
      if(regionIndex<batch.length-1)await sleep(3000);
    }
  }
  if(Object.keys(batchRegions).length!==batch.length)throw new Error("ERA5 batch partial checkpoint merge failed: "+batchName(index));
  await saveCheckpoint(index,batch,batchRegions);
  Object.assign(completed,batchRegions);
  console.log("ERA5 baseline regions validated:",Object.keys(completed).length,"/ 80");
  if(offset+BATCH_SIZE<regions.length)await sleep(5000);
}

if(Object.keys(completed).length!==80||new Set(Object.keys(completed)).size!==80)throw new Error("Final region count validation failed");
for(const region of regions)validateRegion(completed[region.id],region);
const output={schemaVersion:1,provider:"Open-Meteo Historical Weather API",model:"ERA5 reanalysis",referencePeriod:"1991-2020",generatedAt:new Date().toISOString(),rainDayThresholdMm:1,regionCount:80,regions:completed};
await fs.mkdir(DATA_DIR,{recursive:true});
const temp=new URL("era5-1991-2020-normals.json.tmp",DATA_DIR);
await fs.writeFile(temp,JSON.stringify(output));
await fs.rename(temp,FINAL_URL);
const verified=JSON.parse(await fs.readFile(FINAL_URL,"utf8"));
if(verified.regionCount!==80||Object.keys(verified.regions).length!==80)throw new Error("Final JSON region count verification failed");
for(const region of regions)validateRegion(verified.regions[region.id],region);
console.log("SUCCESS: final ERA5 dataset validated: 80 unique regions × 365 day normals.");
