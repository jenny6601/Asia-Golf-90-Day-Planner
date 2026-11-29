import fs from "node:fs/promises";
import {buildRegionalForecastSnapshot,DAILY_FORECAST_FIELDS,SNOW_FORECAST_FIELDS} from "../assets/js/forecast-snapshot-schema.js";

const countryOrder=["JP","KR","CN","VN","TH","MY","SG","ID"];
const retrievedAt=new Date().toISOString();
const snapshotId=retrievedAt.replace(/[:.]/g,"-");
const [registry,courses]=await Promise.all([
 fs.readFile(new URL("../config/global/weather-subregions.json",import.meta.url),"utf8").then(JSON.parse),
 fs.readFile(new URL("../config/global/courses.json",import.meta.url),"utf8").then(JSON.parse)
]);
const courseById=new Map(courses.map(course=>[course.id,course]));
const regions=registry.countries.flatMap(country=>(country.subregions||[]).map(region=>({...region,countryCode:country.countryCode,countryNameZh:country.countryNameZh})))
 .sort((a,b)=>countryOrder.indexOf(a.countryCode)-countryOrder.indexOf(b.countryCode)||a.id.localeCompare(b.id));
if(registry.countries.length!==8||regions.length!==80)throw new Error("Expected exactly eight countries and 80 subregions");
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function fetchForecast(region){
 const point=region.candidateCoordinates;
 if(!point||!Number.isFinite(point.latitude)||!Number.isFinite(point.longitude)||!point.timezone)throw new Error("Invalid representative point: "+region.id);
 const fields=[...DAILY_FORECAST_FIELDS,...(["JP","KR"].includes(region.countryCode)?SNOW_FORECAST_FIELDS:[])];
 const params=new URLSearchParams({
  latitude:String(point.latitude),longitude:String(point.longitude),
  daily:fields.join(","),forecast_days:"16",timezone:point.timezone,
  precipitation_unit:"mm",temperature_unit:"celsius"
 });
 const url="https://api.open-meteo.com/v1/forecast?"+params;
 let lastError;
 for(let attempt=0;attempt<4;attempt++){
  try{
   const response=await fetch(url,{headers:{"User-Agent":"Asia-Golf-90-Day-Planner-Archive/1.0"},signal:AbortSignal.timeout(60000)});
   if(!response.ok){
    const body=await response.json().catch(()=>({}));
    const error=new Error("HTTP "+response.status+" "+(body.reason||body.error||""));
    if(response.status!==429&&response.status<500)throw error;
    lastError=error;
    const retryAfter=Number(response.headers.get("retry-after"));
    await delay(Number.isFinite(retryAfter)&&retryAfter>0?retryAfter*1000:1500*(attempt+1));
    continue;
   }
   const payload=await response.json();
   const course=courseById.get(region.representativeCourseId);
   if(!course||course.countryCode!==region.countryCode||course.subregionId!==region.id)throw new Error("Representative course registry mismatch: "+region.id);
   return buildRegionalForecastSnapshot({
    subregion:region.id,countryCode:region.countryCode,countryNameZh:region.countryNameZh,
    label:region.label||region.subregion,representativeCourseId:course.id,
    representativeCourseName:course.name,timezone:point.timezone,
    representativePoint:{latitude:point.latitude,longitude:point.longitude},
    retrievedAt,payload
   });
  }catch(error){
   lastError=error;
   if(attempt===3)break;
   await delay(1500*(attempt+1));
  }
 }
 throw new Error(region.id+": "+String(lastError));
}
const records=[],errors=[];
for(let i=0;i<regions.length;i++){
 const region=regions[i];
 try{records.push(await fetchForecast(region));}
 catch(error){errors.push({subregionId:region.id,countryCode:region.countryCode,error:String(error)});}
 if((i+1)%5===0)console.log("Archived forecast regions:",i+1,"/ 80; failures:",errors.length);
 await delay(350);
}
const countrySummary=countryOrder.map(code=>{
 const rows=records.filter(row=>row.geography.countryCode===code);
 return {countryCode:code,countryNameZh:rows[0]?.geography.countryNameZh||code,expected:regions.filter(x=>x.countryCode===code).length,archived:rows.length,failed:errors.filter(x=>x.countryCode===code).length};
});
const report={
 schemaVersion:1,recordType:"eight-country-daily-forecast-archive",
 snapshotId,retrievedAt,issueTime:null,
 issueTimeNote:"Open-Meteo Forecast API does not expose a reliable model initialization time in this response; this is a retrieval snapshot, not a model-issue archive.",
 provider:"Open-Meteo Forecast API",requestedForecastDays:16,
 scope:{countryCount:8,subregionCount:80,representativePointPolicy:"one approved representative point per subregion"},
 countrySummary,regionCount:records.length,expectedRegionCount:80,
 complete:records.length===80&&errors.length===0,
 records,errors,
 limitations:[
  "Retrieved forecasts are preserved exactly as returned; retrievedAt is not a substitute for model initialization time.",
  "This archive supports forecast-vintage tracking and future observation pairing only where a trustworthy issue time can be established.",
  "Sixteen-day daily forecasts are archived; D17-D90 seasonal weekly/monthly signals are not deterministic daily forecasts.",
  "A complete snapshot verifies data availability, not forecast accuracy."
 ]
};
const directory="data/eight-country/forecast-archive";
await fs.mkdir(directory,{recursive:true});
const jsonPath=directory+"/"+snapshotId+".json";
await fs.writeFile(jsonPath,JSON.stringify(report,null,2));
const markdown=[
 "# Eight-country daily forecast retrieval snapshot","",
 "- Retrieved: "+retrievedAt,
 "- Snapshot ID: "+snapshotId,
 "- Coverage: "+records.length+"/80 subregions",
 "- Daily horizon: 16 days",
 "- Snow fields: Japan and South Korea only",
 "- Provider issue time: unavailable; retrieval timestamp is not issue time","",
 "| Country | Expected regions | Archived | Failed |",
 "|---|---:|---:|---:|",
 ...countrySummary.map(x=>"| "+x.countryNameZh+" | "+x.expected+" | "+x.archived+" | "+x.failed+" |"),
 "","## Failures",...(errors.length?errors.map(x=>"- "+x.subregionId+": "+x.error):["- None"]),
 "","## Interpretation",...report.limitations.map(x=>"- "+x)
].join("\n");
await fs.writeFile(directory+"/"+snapshotId+".md",markdown);
console.log(markdown);
if(!report.complete)process.exitCode=1;
