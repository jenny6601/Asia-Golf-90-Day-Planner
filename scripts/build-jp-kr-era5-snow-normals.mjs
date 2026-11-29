import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const arg = name => { const i=args.indexOf(name); return i>=0 ? args[i+1] : null; };
const registryPath = arg("--registry") || "config/global/weather-subregions.json";
const outputPath = "public/data/long-range/era5-1991-2020-snow-normals.json";
const checkpointDir = "data/checkpoints/era5-snowfall";
const api = "https://archive-api.open-meteo.com/v1/archive";
const referencePeriod = "1991-2020";
const thresholdCm = 0.1;

const registry = JSON.parse(await fs.readFile(registryPath, "utf8"));
const regions = registry.countries
  .filter(x => ["JP", "KR"].includes(x.countryCode))
  .flatMap(x => (x.subregions || []).map(r => ({ ...r, countryCode: x.countryCode })));
if (regions.length !== 43) throw new Error("Expected 43 JP/KR subregions, found " + regions.length);

const calendar = Array.from({length:365}, (_,i) => new Date(Date.UTC(2001,0,i+1)).toISOString().slice(5,10));
const checkpoints = await fs.readdir(checkpointDir).catch(() => []);
const completed = {};
for (const file of checkpoints.filter(x => /^batch-\d+\.json$/.test(x)).sort()) {
  const data = JSON.parse(await fs.readFile(path.join(checkpointDir,file),"utf8"));
  if (data.referencePeriod !== referencePeriod || data.model !== "ERA5") continue;
  Object.assign(completed,data.regions || {});
}
console.log("Resume state: " + Object.keys(completed).length + "/43 regions");

async function download(region) {
  const p = region.candidateCoordinates || {};
  const lat = Number(p.latitude), lon = Number(p.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error("Missing coordinates: " + region.id);
  const timezone = p.timezone || (region.countryCode === "KR" ? "Asia/Seoul" : "Asia/Tokyo");
  const q = new URLSearchParams({
    latitude:String(lat), longitude:String(lon),
    start_date:"1991-01-01", end_date:"2020-12-31",
    daily:"snowfall_sum", timezone, models:"era5"
  });
  let response;
  let lastError;
  for (let attempt=0; attempt<6; attempt++) {
    try {
      response = await fetch(api + "?" + q, { signal: AbortSignal.timeout(60000) });
      if (response.ok) break;
      const body = await response.text();
      if (![408,429,500,502,503,504].includes(response.status) || attempt===5)
        throw new Error(region.id + " HTTP " + response.status + ": " + body.slice(0,400));
      lastError = new Error(region.id + " HTTP " + response.status);
    } catch (error) {
      lastError = error;
      if (attempt===5) throw new Error(region.id + " request failed after 6 attempts: " + String(error));
    }
    const delayMs = Math.min(30000, 5000 * (attempt + 1));
    console.log("RETRY " + region.id + " attempt " + (attempt+2) + "/6 after " + delayMs + "ms: " + String(lastError));
    await new Promise(r=>setTimeout(r,delayMs));
  }
  if (!response?.ok) throw new Error(region.id + " request failed: " + String(lastError));
  const payload = await response.json();
  const dates = payload.daily?.time, values = payload.daily?.snowfall_sum;
  if (!Array.isArray(dates) || !Array.isArray(values) || dates.length!==values.length || dates.length<10950)
    throw new Error(region.id + " invalid ERA5 daily snowfall series");
  const grouped = new Map(calendar.map(k=>[k,[]]));
  for(let i=0;i<dates.length;i++){
    const key=dates[i].slice(5,10);
    if(key==="02-29" || !grouped.has(key)) continue;
    const v=values[i];
    if(typeof v==="number" && Number.isFinite(v) && v>=0) grouped.get(key).push(v);
  }
  const daily=calendar.map((key,i)=>{
    const a=grouped.get(key);
    if(a.length<29) throw new Error(region.id+" "+key+" only "+a.length+" valid years");
    const mean=a.reduce((s,v)=>s+v,0)/a.length;
    const snowDays=a.filter(v=>v>=thresholdCm).length;
    return {dayOfYear:i+1,monthDay:key,snowfallMeanCm:+mean.toFixed(3),
      snowfallDayFrequency:+(snowDays/a.length*100).toFixed(1),sampleYears:a.length};
  });
  return {id:region.id,countryCode:region.countryCode,label:region.label,
    latitude:lat,longitude:lon,timezone,status:"complete",daily};
}

await fs.mkdir(checkpointDir,{recursive:true});
let dirty=[];
async function saveCheckpoint() {
  if (!dirty.length) return;
  const count=Object.keys(completed).length;
  const file=path.join(checkpointDir,"batch-"+String(count).padStart(2,"0")+".json");
  await fs.writeFile(file,JSON.stringify({schemaVersion:1,provider:"Open-Meteo Historical Weather API",
    model:"ERA5",referencePeriod,thresholdCm,regionCount:count,regions:completed}));
  execFileSync("git",["add",file]);
  execFileSync("git",["-c","user.name=github-actions[bot]","-c","user.email=41898282+github-actions[bot]@users.noreply.github.com",
    "commit","-m","Save ERA5 snowfall checkpoint "+count+"/43"]);
  execFileSync("git",["push","origin","HEAD"]);
  console.log("CHECKPOINT PUSHED "+count+"/43");
  dirty=[];
}


for(let i=0;i<regions.length;i++){
  const r=regions[i];
  if(completed[r.id]?.status==="complete" && completed[r.id]?.daily?.length===365) {
    console.log("SKIP "+r.id); continue;
  }
  console.log("FETCH "+(i+1)+"/43 "+r.id);
  try {
    completed[r.id]=await download(r);
    dirty.push(r.id);
    await new Promise(resolve=>setTimeout(resolve,1000));
  } catch (error) {
    console.error("DOWNLOAD FAILED; saving completed regions before exit: "+String(error));
    if (dirty.length) await saveCheckpoint();
    throw error;
  }
  if(dirty.length>=10 || i===regions.length-1) await saveCheckpoint();
}
const dataset={schemaVersion:1,provider:"Open-Meteo Historical Weather API",
  model:"ERA5 reanalysis",referencePeriod,startDate:"1991-01-01",endDate:"2020-12-31",
  snowfallUnit:"cm",snowfallDayThresholdCm:thresholdCm,regionCount:Object.keys(completed).length,regions:completed};
if(dataset.regionCount!==43) throw new Error("Final region count is not 43");
for(const r of Object.values(completed)){
  if(r.status!=="complete" || r.daily.length!==365 ||
    r.daily.some((d,i)=>d.dayOfYear!==i+1 || d.sampleYears<29))
    throw new Error("Final validation failed: "+r.id);
}
await fs.mkdir(path.dirname(outputPath),{recursive:true});
await fs.writeFile(outputPath,JSON.stringify(dataset));
execFileSync("git",["add",outputPath]);
execFileSync("git",["-c","user.name=github-actions[bot]","-c","user.email=41898282+github-actions[bot]@users.noreply.github.com",
  "commit","-m","Publish validated 43-region ERA5 snowfall normals"]);
execFileSync("git",["push","origin","HEAD"]);
console.log("SUCCESS: 43 regions × 365 calendar days validated and published.");
