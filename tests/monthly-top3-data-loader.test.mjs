import test from "node:test";
import assert from "node:assert/strict";
import {loadMonthlyTop3Dataset,resetMonthlyTop3DatasetCache} from "../assets/js/monthly-top3-data-loader.js";

const valid=()=>({product:"ASIA_80_REGION_MONTHLY_TOP3_WITH_DISPLAY_POLICY",
 displayPolicy:{applied:true},totalRegions:80,regions:Array.from({length:80},(_,i)=>({subregionId:"R"+i}))});
test("loads and caches the generated same-origin dataset",async()=>{
 resetMonthlyTop3DatasetCache();let calls=0;
 const fetchImpl=async()=>{calls++;return {ok:true,json:async()=>valid()}};
 const first=await loadMonthlyTop3Dataset({fetchImpl});
 const second=await loadMonthlyTop3Dataset({fetchImpl});
 assert.equal(first,second);assert.equal(calls,1);
});
test("rejects a missing data file and permits retry",async()=>{
 resetMonthlyTop3DatasetCache();let calls=0;
 const fetchImpl=async()=>{calls++;return calls===1?{ok:false,status:404}:{ok:true,json:async()=>valid()}};
 await assert.rejects(()=>loadMonthlyTop3Dataset({fetchImpl}),/HTTP 404/);
 const recovered=await loadMonthlyTop3Dataset({fetchImpl});
 assert.equal(recovered.regions.length,80);assert.equal(calls,2);
});
test("rejects incomplete or non-policy datasets",async()=>{
 resetMonthlyTop3DatasetCache();
 await assert.rejects(()=>loadMonthlyTop3Dataset({fetchImpl:async()=>({ok:true,json:async()=>({totalRegions:80,regions:[]})})}),/runtime contract/);
});
