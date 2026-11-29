import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const script=new URL("../scripts/validate_asia_80_region_d17_d90_integrity.mjs",import.meta.url);
const counts={JP:37,KR:6,CN:7,VN:6,TH:7,MY:8,SG:1,ID:8};
function region(countryCode,index){
 return {
  countryCode,subregionId:countryCode+"-"+index,status:"complete",
  outlook:{coverage:{expectedDays:74,representedDays:74,missingDays:0,overlappingDays:0},
   periods:[
    ...Array.from({length:5},(_,i)=>({periodType:"weekly",modelFamily:"ECMWF EC46"})),
    ...Array.from({length:2},(_,i)=>({periodType:"monthly",modelFamily:"ECMWF SEAS5"}))
   ]},
  dailySignals:[44,45].map(leadDay=>({leadDay,provider:"Open-Meteo Seasonal Forecast API",model:"ECMWF EC46",product:"native_daily",quality:"raw_model_output_not_skill_calibrated",available:true,fields:{precipitation_sum:1.2,temperature_2m_max:24,temperature_2m_min:18}}))
 };
}
function fixture(){
 const regions=[];
 for(const [code,count] of Object.entries(counts))for(let i=0;i<count;i++)regions.push(region(code,i));
 return {expectedRegions:80,dailySignalCoverage:{expectedRegionDays:160,availableRegionDays:160,D44:80,D45:80},regions};
}
async function run(data){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),"asia-integrity-"));
 const input=path.join(dir,"input.json"),output=path.join(dir,"report.json");
 await fs.writeFile(input,JSON.stringify(data));
 const result=spawnSync(process.execPath,[script.pathname,input,output],{encoding:"utf8"});
 const report=JSON.parse(await fs.readFile(output,"utf8"));
 await fs.rm(dir,{recursive:true,force:true});
 return {result,report};
}
test("passes complete 80-region source-integrity fixture",async()=>{
 const {result,report}=await run(fixture());
 assert.equal(result.status,0,result.stderr);
 assert.equal(report.status,"PASS");
 assert.deepEqual(report.dailySignalCoverage,{expectedRegionDays:160,verifiedRegionDays:160,D44:80,D45:80});
});
test("fails when a D45 signal is missing",async()=>{
 const data=fixture();data.regions[0].dailySignals=data.regions[0].dailySignals.filter(x=>x.leadDay!==45);
 const {result,report}=await run(data);
 assert.equal(result.status,1);
 assert.equal(report.status,"FAIL");
 assert.ok(report.errors.some(x=>x.includes("D45 daily signal")));
});
test("fails when native daily provenance is mislabelled",async()=>{
 const data=fixture();data.regions[0].dailySignals[0].model="SEAS5";
 const {result,report}=await run(data);
 assert.equal(result.status,1);
 assert.ok(report.errors.some(x=>x.includes("values/provenance invalid")));
});
