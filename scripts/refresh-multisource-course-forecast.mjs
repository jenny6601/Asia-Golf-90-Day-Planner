import fs from "node:fs/promises";
import {fetchVisualCrossing,fetchForeca,buildMultiSourceComparison} from "../assets/js/multi-source-weather.js";
const courses=JSON.parse(await fs.readFile(new URL("../config/global/courses.json",import.meta.url),"utf8"));
const requestedId=process.env.COURSE_ID||"all";
const representatives=courses.filter(c=>c.regionalRepresentative===true && Number.isFinite(c.latitude)&&Number.isFinite(c.longitude));
const selected=requestedId==="all"?representatives:representatives.filter(c=>c.id===requestedId);
if(!selected.length)throw new Error("No regional representative found for COURSE_ID="+requestedId);
const now=new Date(),addDays=n=>new Date(now.getTime()+n*86400000).toISOString().slice(0,10);
const startDate=addDays(0),endDate=addDays(15),dir=new URL("../data/multi-source-course-forecasts/",import.meta.url);\nconst runStamp=new Date().toISOString().replace(/[:.]/g,"-");\nconst historyDir=new URL("history/"+startDate+"/",dir);\nawait fs.mkdir(historyDir,{recursive:true});
await fs.mkdir(dir,{recursive:true});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),results=[];
for(let i=0;i<selected.length;i+=3){
 const batch=selected.slice(i,i+3);
 const batchResults=await Promise.all(batch.map(async course=>{
  const point=course.candidateCoordinates||course,selectedCourse={...course,latitude:point.latitude,longitude:point.longitude,timezone:point.timezone||course.timezone};
  const outcomes=await Promise.allSettled([
   fetchVisualCrossing(selectedCourse,{apiKey:process.env.VISUAL_CROSSING_API_KEY,startDate,endDate}),
   fetchForeca(selectedCourse,{apiKey:process.env.FORECA_API_KEY,periods:169})
  ]);
  const names=["visualCrossing","foreca"],sources={},errors={};
  outcomes.forEach((x,j)=>{if(x.status==="fulfilled")sources[names[j]]=x.value;else errors[names[j]]=String(x.reason?.message||x.reason)});
  const output={schemaVersion:1,course:{id:selectedCourse.id,name:selectedCourse.name,countryCode:selectedCourse.countryCode,subregionId:selectedCourse.subregionId,latitude:selectedCourse.latitude,longitude:selectedCourse.longitude,timezone:selectedCourse.timezone},generatedAt:new Date().toISOString(),range:{startDate,endDate},sources,comparison:buildMultiSourceComparison(sources),errors,sourceCount:Object.keys(sources).length};
  const serialized=JSON.stringify(output,null,2)+"\n";
  await fs.writeFile(new URL(selectedCourse.id+".json",dir),serialized);
  await fs.writeFile(new URL(selectedCourse.id+"-"+runStamp+".json",historyDir),serialized);
  return {courseId:selectedCourse.id,countryCode:selectedCourse.countryCode,subregionId:selectedCourse.subregionId,sourceCount:output.sourceCount,vcRows:sources.visualCrossing?.hourly?.length||0,foreca3hRows:sources.foreca?.threeHourly?.length||0,errors};
 }));
 results.push(...batchResults);console.log(JSON.stringify({completed:results.length,total:selected.length,batch:batchResults},null,2));
 if(i+3<selected.length)await sleep(1200);
}
const summary={schemaVersion:1,generatedAt:new Date().toISOString(),range:{startDate,endDate},requestedCourseId:requestedId,total:selected.length,success:results.filter(x=>x.sourceCount===2).length,partial:results.filter(x=>x.sourceCount===1).length,failed:results.filter(x=>x.sourceCount===0).length,results};
await fs.writeFile(new URL("multi-source-refresh-summary.json",dir),JSON.stringify(summary,null,2)+"\n");
await fs.writeFile(new URL("summary-"+runStamp+".json",historyDir),JSON.stringify(summary,null,2)+"\n");
console.log("FINAL "+JSON.stringify({total:summary.total,success:summary.success,partial:summary.partial,failed:summary.failed}));
if(summary.success===0)process.exitCode=1;
