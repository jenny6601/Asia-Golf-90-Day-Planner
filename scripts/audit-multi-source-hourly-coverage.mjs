import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../data/multi-source-course-forecasts");
const finite=n=>typeof n==="number"&&Number.isFinite(n);
const dateOf=x=>String(x?.time||x?.date||"").slice(0,10);
const sourceStats=source=>{
 const hourly=source?.hourly||[],three=source?.threeHourly||[],daily=source?.daily||[];
 const times=new Set([...hourly,...three].map(x=>String(x.time||"").slice(0,13)));
 return {
  dailyRows:daily.length,hourlyRows:hourly.length,threeHourlyRows:three.length,
  hourlyDates:new Set(hourly.map(dateOf)).size,
  threeHourlyDates:new Set(three.map(dateOf)).size,
  dailyDates:new Set(daily.map(dateOf)).size,
  latestDaily:daily.map(dateOf).sort().at(-1)||null,
  hourlyMetrics:{temperature:hourly.filter(x=>finite(x.temperature)).length,rainProbability:hourly.filter(x=>finite(x.precipitationProbability)).length,precipitation:hourly.filter(x=>finite(x.precipitation)).length},
  threeHourlyMetrics:{temperature:three.filter(x=>finite(x.temperature)).length,rainProbability:three.filter(x=>finite(x.precipitationProbability)).length,precipitation:three.filter(x=>finite(x.precipitation)).length},
  uniqueHourlyTimes:times.size
 };
};
export async function auditMultiSourceSnapshots(directory=root){
 const files=(await fs.readdir(directory)).filter(x=>x.endsWith(".json")&&!x.startsWith(".")).sort();
 const rows=[];
 for(const file of files){
  try{
   const data=JSON.parse(await fs.readFile(path.join(directory,file),"utf8"));
   const vc=sourceStats(data.sources?.visualCrossing),foreca=sourceStats(data.sources?.foreca);
   rows.push({file,courseId:data.course?.id||file.replace(/\.json$/,""),country:data.course?.countryCode||"UNKNOWN",region:data.course?.subregionId||"UNKNOWN",generatedAt:data.generatedAt||null,vc,foreca,hasVC:vc.dailyRows>0||vc.hourlyRows>0,hasForeca:foreca.dailyRows>0||foreca.hourlyRows>0||foreca.threeHourlyRows>0});
  }catch(error){rows.push({file,error:String(error)})}
 }
 const countries={};
 for(const row of rows){
  const c=row.country||"UNKNOWN";
  countries[c]??={regions:0,vcPresent:0,forecaPresent:0,vcHourlyRows:0,forecaHourlyRows:0,forecaThreeHourlyRows:0,vcDailyRows:0,forecaDailyRows:0,errors:0};
  const g=countries[c];g.regions++;
  if(row.hasVC)g.vcPresent++;if(row.hasForeca)g.forecaPresent++;
  g.vcHourlyRows+=row.vc?.hourlyRows||0;g.forecaHourlyRows+=row.foreca?.hourlyRows||0;g.forecaThreeHourlyRows+=row.foreca?.threeHourlyRows||0;
  g.vcDailyRows+=row.vc?.dailyRows||0;g.forecaDailyRows+=row.foreca?.dailyRows||0;if(row.error)g.errors++;
 }
 return {generatedAt:new Date().toISOString(),snapshotCount:rows.length,countries,missingVC:rows.filter(x=>!x.hasVC).map(x=>x.courseId),missingForeca:rows.filter(x=>!x.hasForeca).map(x=>x.courseId),readErrors:rows.filter(x=>x.error),regions:rows};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const report=await auditMultiSourceSnapshots();
 console.log(JSON.stringify(report,null,2));
}
