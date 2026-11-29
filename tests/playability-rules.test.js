import test from "node:test";
import assert from "node:assert/strict";
import {assessEnvironmentalUnsuitability} from "../assets/js/playability-rules.js";

const countries=["JP","KR","CN","VN","TH","MY","SG","ID"];

test("freezing minimum temperature is unsuitable in all eight countries",()=>{
 for(const countryCode of countries){
  const result=assessEnvironmentalUnsuitability({countryCode,lowTemp:0});
  assert.equal(result.freezingRisk,true,countryCode);
  assert.equal(result.unsuitable,true,countryCode);
 }
});

test("any positive snowfall, snow depth or historical snow frequency is unsuitable in Japan and Korea",()=>{
 for(const countryCode of ["JP","KR"]){
  for(const field of ["snowfall","snowDepth","snowFrequency"]){
   const result=assessEnvironmentalUnsuitability({countryCode,[field]:0.01});
   assert.equal(result.snowRisk,true,countryCode+" "+field);
   assert.equal(result.unsuitable,true,countryCode+" "+field);
  }
 }
});

test("snow signals do not affect the other six countries",()=>{
 for(const countryCode of countries.filter(code=>!["JP","KR"].includes(code))){
  const result=assessEnvironmentalUnsuitability({countryCode,snowfall:3,snowDepth:0.2,snowFrequency:10});
  assert.equal(result.snowRisk,false,countryCode);
  assert.equal(result.unsuitable,false,countryCode);
 }
});

test("freezing threshold is inclusive and positive temperatures are not freezing overrides",()=>{
 assert.equal(assessEnvironmentalUnsuitability({countryCode:"CN",lowTemp:0}).unsuitable,true);
 assert.equal(assessEnvironmentalUnsuitability({countryCode:"CN",lowTemp:0.1}).unsuitable,false);
 assert.equal(assessEnvironmentalUnsuitability({countryCode:"CN",lowTemp:-0.1}).unsuitable,true);
});

test("missing temperature and zero snow values do not create a false override",()=>{
 const result=assessEnvironmentalUnsuitability({countryCode:"JP",lowTemp:null,snowfall:0,snowDepth:0,snowFrequency:0});
 assert.deepEqual(result,{freezingRisk:false,snowRisk:false,unsuitable:false});
});
