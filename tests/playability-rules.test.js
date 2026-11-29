import test from "node:test";
import assert from "node:assert/strict";
import {assessEnvironmentalUnsuitability} from "../assets/js/playability-rules.js";

const countries=["JP","KR","CN","VN","TH","MY","SG","ID"];

test("minimum temperature at or below zero is unsuitable in all eight countries",()=>{
 for(const countryCode of countries){
  for(const lowTemp of [0,-0.1]){
   const result=assessEnvironmentalUnsuitability({countryCode,lowTemp});
   assert.equal(result.freezingRisk,true,countryCode+" "+lowTemp);
   assert.equal(result.unsuitable,true,countryCode+" "+lowTemp);
  }
 }
});

test("actual snowfall, snow cover, and snow weather codes are unsuitable in Japan and Korea",()=>{
 for(const countryCode of ["JP","KR"]){
  for(const input of [{snowfall:0.01},{snowDepth:0.01},{weatherCodes:[71]},{weatherCodes:[85]}]){
   const result=assessEnvironmentalUnsuitability({countryCode,...input});
   assert.equal(result.snowRisk,true,countryCode+" "+JSON.stringify(input));
   assert.equal(result.unsuitable,true,countryCode+" "+JSON.stringify(input));
  }
 }
});

test("historical snowfall frequency alone does not falsely mark a specific day unsuitable",()=>{
 for(const countryCode of ["JP","KR"]){
  const result=assessEnvironmentalUnsuitability({countryCode,lowTemp:4,snowFrequency:12});
  assert.equal(result.snowRisk,false,countryCode);
  assert.equal(result.unsuitable,false,countryCode);
 }
});

test("snow signals do not affect the other six countries",()=>{
 for(const countryCode of countries.filter(code=>!["JP","KR"].includes(code))){
  const result=assessEnvironmentalUnsuitability({countryCode,snowfall:3,snowDepth:0.2,weatherCodes:[71]});
  assert.equal(result.snowRisk,false,countryCode);
  assert.equal(result.unsuitable,false,countryCode);
 }
});

test("zero-degree threshold is inclusive and positive temperatures are not freezing overrides",()=>{
 assert.equal(assessEnvironmentalUnsuitability({countryCode:"CN",lowTemp:0}).unsuitable,true);
 assert.equal(assessEnvironmentalUnsuitability({countryCode:"CN",lowTemp:0.1}).unsuitable,false);
 assert.equal(assessEnvironmentalUnsuitability({countryCode:"CN",lowTemp:-0.1}).unsuitable,true);
});

test("missing temperature and zero snow values do not create a false override",()=>{
 const result=assessEnvironmentalUnsuitability({countryCode:"JP",lowTemp:null,snowfall:0,snowDepth:0,weatherCodes:[0]});
 assert.deepEqual(result,{freezingRisk:false,snowRisk:false,unsuitable:false});
});
