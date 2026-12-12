import fs from "node:fs/promises";
import {fetchForeca,buildMultiSourceComparison} from "../assets/js/multi-source-weather.js";

const dir=new URL("../data/multi-source-course-forecasts/",import.meta.url);
const summaryUrl=new URL("multi-source-refresh-summary.json",dir);
const summary=JSON.parse(await fs.readFile(summaryUrl,"utf8"));
const courses=JSON.parse(await fs.readFile(new URL("../config/global/courses.json",import.meta.url),"utf8"));
const representatives=courses.filter(c=>c.regionalRepresentative===true&&Number.isFinite(c.latitude)&&Number.isFinite(c.longitude));
const byId=new Map(representatives.map(c=>[c.id,c]));
const failed=summary.results.filter(x=>x.errors?.foreca);
const apiKey=process.env.FORECA_API_KEY;
if(!apiKey)throw new Error("FORECA_API_KEY missing");
if(!failed.length){console.log("No Foreca failures to retry.");process.exit(0);}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const runStamp=new Date().toISOString().replace(/[:.]/g,"-");
const historyDir=new URL("history/"+summary.range.startDate+"/",dir);
await fs.mkdir(historyDir,{recursive:true});
let recovered=0;
for(let i=0;i<failed.length;i++){
 const item=failed[i],course=byId.get(item.courseId);
 if(!course){console.warn("Course not found; skipping "+item.courseId);continue;}
 const point=course.candidateCoordinates||course;
 const selectedCourse={...course,latitude:point.latitude,longitude:point.longitude,timezone:point.timezone||course.timezone};
 const fileUrl=new URL(item.courseId+".json",dir);
 const snapshot=JSON.parse(await fs.readFile(fileUrl,"utf8"));
 try{
  const foreca=await fetchForeca(selectedCourse,{apiKey,periods:169});
  snapshot.sources={...(snapshot.sources||{}),foreca};
  snapshot.errors={...(snapshot.errors||{})};
  delete snapshot.errors.foreca;
  snapshot.sourceCount=Object.keys(snapshot.sources).length;
  snapshot.comparison=buildMultiSourceComparison(snapshot.sources);
  snapshot.generatedAt=new Date().toISOString();
  const serialized=JSON.stringify(snapshot,null,2)+"\n";
  await fs.writeFile(fileUrl,serialized);
  await fs.writeFile(new URL(item.courseId+"-"+runStamp+".json",historyDir),serialized);
  item.sourceCount=snapshot.sourceCount;
  item.foreca3hRows=foreca.threeHourly?.length||0;
  item.errors=snapshot.errors;
  recovered++;
  console.log(JSON.stringify({completed:i+1,total:failed.length,courseId:item.courseId,status:"recovered",forecaHourly:foreca.hourly?.length||0,foreca3h:item.foreca3hRows,forecaDaily:foreca.daily?.length||0}));
 }catch(error){
  item.errors={...(item.errors||{}),foreca:String(error?.message||error)};
  console.warn(JSON.stringify({completed:i+1,total:failed.length,courseId:item.courseId,status:"failed",error:item.errors.foreca}));
 }
 if(i+1<failed.length)await sleep(2500);
}
summary.generatedAt=new Date().toISOString();
summary.success=summary.results.filter(x=>x.sourceCount===2).length;
summary.partial=summary.results.filter(x=>x.sourceCount===1).length;
summary.failed=summary.results.filter(x=>x.sourceCount===0).length;
await fs.writeFile(summaryUrl,JSON.stringify(summary,null,2)+"\n");
await fs.writeFile(new URL("summary-"+runStamp+".json",historyDir),JSON.stringify(summary,null,2)+"\n");
console.log("FINAL "+JSON.stringify({attempted:failed.length,recovered,remainingForecaFailures:summary.results.filter(x=>x.errors?.foreca).length,total:summary.total,success:summary.success,partial:summary.partial,failed:summary.failed}));
