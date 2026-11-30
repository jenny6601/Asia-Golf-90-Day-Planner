import test from "node:test";
import assert from "node:assert/strict";
import {assessSixHourDataCompleteness} from "../assets/js/six-hour-data-completeness.js";

const complete=()=>Array.from({length:6},(_,i)=>({time:String(i+9).padStart(2,"0")+":00",rain:20,mm:0,temp:24}));

test("accepts six complete hours with all required assessment fields",()=>{
 const result=assessSixHourDataCompleteness(complete());
 assert.equal(result.complete,true);
 assert.deepEqual(result.missingMetrics,[]);
});

test("rejects a partial six-hour window instead of treating missing hours as dry",()=>{
 const result=assessSixHourDataCompleteness(complete().slice(0,5));
 assert.equal(result.complete,false);
 assert.equal(result.validHours,5);
 assert.deepEqual(result.missingMetrics,["rain","mm","temp"]);
});

test("rejects missing rainfall probability even when other fields are present",()=>{
 const rows=complete();rows[2].rain=null;
 const result=assessSixHourDataCompleteness(rows);
 assert.equal(result.complete,false);
 assert.deepEqual(result.missingMetrics,["rain"]);
});

test("rejects missing precipitation amount and temperature independently",()=>{
 const rows=complete();rows[1].mm=null;rows[4].temp=NaN;
 const result=assessSixHourDataCompleteness(rows);
 assert.equal(result.complete,false);
 assert.deepEqual(result.missingMetrics,["mm","temp"]);
});

test("throws on invalid expected hour count",()=>{
 assert.throws(()=>assessSixHourDataCompleteness(complete(),0),TypeError);
});
