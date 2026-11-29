import test from "node:test";
import assert from "node:assert/strict";
import { buildColdPenaltySensitivity } from "../scripts/audit_asia_80_region_cold_penalty_sensitivity.mjs";

test("requires complete 80-region source before sensitivity analysis",()=>{
  assert.throws(()=>buildColdPenaltySensitivity({expectedRegions:79,successfulRegions:79,failedRegions:0,regions:[]}),/complete 80-region/);
});

test("converts 80-region outlook rows and evaluates all 240 monthly buckets",()=>{
 const today="2026-11-29";
 const historicalDays=[];
 for(let offset=0;offset<=100;offset++){
  const d=new Date(today+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+offset);
  historicalDays.push({date:d.toISOString().slice(0,10),rainFrequency:20,rainMean:1.2,highMean:3,lowMean:-4});
 }
 const regions=Array.from({length:80},(_,i)=>({
  countryCode:["JP","KR","CN","VN","TH","MY","SG","ID"][i%8],
  subregionId:"TEST-"+i,
  outlook:{today,periods:[]},
  dailySignals:[],
  historicalDays
 }));
 const report=buildColdPenaltySensitivity({expectedRegions:80,successfulRegions:80,failedRegions:0,regions});
 assert.equal(report.baseline.regions,80);
 assert.equal(report.baseline.regionMonthBuckets,240);
 assert.equal(report.scenarios.length,4);
});
