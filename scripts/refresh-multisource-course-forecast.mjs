import fs from "node:fs/promises";
import {fetchVisualCrossing,fetchForeca,buildMultiSourceComparison} from "../assets/js/multi-source-weather.js";
const [courses]=await Promise.all([fs.readFile(new URL("../config/global/courses.json",import.meta.url),"utf8").then(JSON.parse)]);
const courseId=process.env.COURSE_ID||"vn-vn-north-01";
const course=courses.find(c=>c.id===courseId);
if(!course)throw new Error("Unknown COURSE_ID: "+courseId);
const point=course.candidateCoordinates||course;
const selected={...course,latitude:point.latitude,longitude:point.longitude,timezone:point.timezone||course.timezone};
if(!Number.isFinite(selected.latitude)||!Number.isFinite(selected.longitude))throw new Error("Course coordinates missing");
const now=new Date();
const addDays=n=>new Date(now.getTime()+n*86400000).toISOString().slice(0,10);
const startDate=addDays(0),endDate=addDays(15);
const outcomes=await Promise.allSettled([
 fetchVisualCrossing(selected,{apiKey:process.env.VISUAL_CROSSING_API_KEY,startDate,endDate}),
 fetchForeca(selected,{apiKey:process.env.FORECA_API_KEY,periods:169})
]);
const names=["visualCrossing","foreca"],sources={},errors={};
outcomes.forEach((x,i)=>{if(x.status==="fulfilled")sources[names[i]]=x.value;else errors[names[i]]=String(x.reason?.message||x.reason)});
const output={schemaVersion:1,course:{id:selected.id,name:selected.name,latitude:selected.latitude,longitude:selected.longitude,timezone:selected.timezone},generatedAt:new Date().toISOString(),range:{startDate,endDate},sources,comparison:buildMultiSourceComparison(sources),errors,sourceCount:Object.keys(sources).length};
const dir=new URL("../data/multi-source-course-forecasts/",import.meta.url);await fs.mkdir(dir,{recursive:true});
await fs.writeFile(new URL(selected.id+".json",dir),JSON.stringify(output,null,2)+"\n");
console.log(JSON.stringify({courseId,sourceCount:output.sourceCount,rows:output.comparison.length,errors},null,2));
if(!output.sourceCount)process.exitCode=1;
