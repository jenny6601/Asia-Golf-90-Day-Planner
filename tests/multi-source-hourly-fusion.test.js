import test from "node:test";
import assert from "node:assert/strict";
import {fuseHourlyCourseRecords} from "../assets/js/multi-source-hourly-fusion.js";

const om=[{time:"10:00",temp:15.2,feel:15,rain:11,mm:0,code:3,wind:8,gust:12}];
const snapshot={
 sources:{
  visualCrossing:{hourly:[{time:"2026-12-14T10:00:00",temperature:14.8,feelsLike:14.8,precipitationProbability:23,precipitation:0}]},
  foreca:{hourly:[],threeHourly:[{time:"2026-12-14T10:00+07:00",temperature:19,feelsLike:19,precipitationProbability:72,precipitation:.51}]}
 }
};

test("uses exact-time three-provider median for playability inputs",()=>{
 const [r]=fuseHourlyCourseRecords(om,snapshot,"2026-12-14");
 assert.equal(r.temp,15.2);
 assert.equal(r.feel,15);
 assert.equal(r.rain,23);
 assert.equal(r.mm,0);
 assert.equal(r.code,3);
 assert.deepEqual(r.fusion.sourceCount,{temperature:3,feelsLike:3,rainProbability:3,precipitation:3});
 assert.equal(r.fusion.providers.foreca,true);
});

test("uses Foreca three-hour values only at exact forecast timestamps",()=>{
 const [r]=fuseHourlyCourseRecords(om,{sources:{foreca:{threeHourly:[{time:"2026-12-14T13:00+07:00",temperature:20,feelsLike:20,precipitationProbability:69,precipitation:.5}]}}},"2026-12-14");
 assert.equal(r.temp,15.2);
 assert.equal(r.rain,11);
 assert.equal(r.fusion.providers.foreca,false);
});

test("does not invent missing values or replace absent provider values with zero",()=>{
 const [r]=fuseHourlyCourseRecords([{time:"10:00",temp:15,feel:null,rain:11,mm:null,code:3}],{sources:{visualCrossing:{hourly:[{time:"2026-12-14T10:00:00",temperature:null,feelsLike:null,precipitationProbability:null,precipitation:null}]}}},"2026-12-14");
 assert.equal(r.temp,15);
 assert.equal(r.feel,null);
 assert.equal(r.rain,11);
 assert.equal(r.mm,null);
 assert.equal(r.fusion.sourceCount.feelsLike,0);
});

test("supports Visual Crossing and Foreca snapshots missing without breaking Open-Meteo fallback",()=>{
 const [r]=fuseHourlyCourseRecords(om,null,"2026-12-14");
 assert.equal(r.temp,15.2);
 assert.equal(r.rain,11);
 assert.equal(r.fusion.sourceCount.temperature,1);
});
