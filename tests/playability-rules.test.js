import test from "node:test";
import assert from "node:assert/strict";
import {assessEnvironmentalUnsuitability,assessDailyEnvironmentalUnsuitability,hasRequiredEnvironmentalSafetyData} from "../assets/js/playability-rules.js";
import {buildFiveDayWindows,pickRecommendedFiveDayWindows} from "../assets/js/recommendation-windows.js";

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

test("any forecast snow weather code is unsuitable in Japan and Korea regardless of amount or depth",()=>{
 for(const countryCode of ["JP","KR"]){
  for(const weatherCodes of [[71],[73],[75],[77],[85],[86],["71"]]){
   const result=assessEnvironmentalUnsuitability({countryCode,lowTemp:4,weatherCodes,snowfall:0,snowDepth:0});
   assert.equal(result.snowRisk,true,countryCode+" "+JSON.stringify(weatherCodes));
   assert.equal(result.unsuitable,true,countryCode+" "+JSON.stringify(weatherCodes));
  }
 }
});

test("any positive actual snowfall triggers the Japan/Korea snow override; snow depth alone does not",()=>{
 for(const countryCode of ["JP","KR"]){
  for(const snowfall of [0.01,10]){
   const result=assessEnvironmentalUnsuitability({countryCode,lowTemp:4,snowfall,weatherCodes:[0]});
   assert.equal(result.snowRisk,true,countryCode+" snowfall="+snowfall);
   assert.equal(result.unsuitable,true,countryCode+" snowfall="+snowfall);
  }
  const depthOnly=assessEnvironmentalUnsuitability({countryCode,lowTemp:4,snowDepth:0.01,weatherCodes:[0]});
  assert.equal(depthOnly.snowRisk,false,countryCode);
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


const integrationDates=Array.from({length:5},(_,i)=>"2026-12-"+String(i+1).padStart(2,"0"));
function buildSafetyIntegratedWindow(countryCode,override){
 const assessment=integrationDates.map((date,index)=>{
  const lowTemp=override.kind==="freeze"&&index===2?0:8;
  const weatherCodes=override.kind==="snow"&&index===2?[71]:[0];
  const risk=assessEnvironmentalUnsuitability({countryCode,lowTemp,snowfall:0,snowDepth:0,weatherCodes});
  const status=risk.unsuitable?"不適":"適打";
  return {date,valid:true,grade:risk.unsuitable?3:0,chance:10,amount:.2,status};
 });
 return pickRecommendedFiveDayWindows(buildFiveDayWindows(assessment,integrationDates),3);
}

test("safety overrides flow through to trip recommendations: freezing excludes core days in all eight countries",()=>{
 for(const countryCode of countries){
  const recommended=buildSafetyIntegratedWindow(countryCode,{kind:"freeze"});
  assert.equal(recommended.length,0,countryCode+" must not recommend a trip with a 0°C core day");
 }
});

test("snowfall excludes core days only in Japan and Korea, not the other six countries",()=>{
 for(const countryCode of countries){
  const recommended=buildSafetyIntegratedWindow(countryCode,{kind:"snow"});
  if(["JP","KR"].includes(countryCode))assert.equal(recommended.length,0,countryCode+" snow day must be excluded");
  else assert.equal(recommended.length,1,countryCode+" must not apply snow override");
 }
});

test("historical snowfall normals are context only and never trigger a daily snow override",()=>{
 for(const countryCode of ["JP","KR"]){
  const result=assessDailyEnvironmentalUnsuitability({countryCode,lowTemp:4,snowfall:2.4,snowDepth:0.8,weatherCodes:[71],actualForecast:false});
  assert.deepEqual(result,{freezingRisk:false,snowRisk:false,unsuitable:false},countryCode);
 }
});
test("actual daily snow forecast remains a hard override in Japan and Korea",()=>{
 for(const countryCode of ["JP","KR"]){
  const result=assessDailyEnvironmentalUnsuitability({countryCode,lowTemp:4,snowfall:0,snowDepth:0,weatherCodes:[71],actualForecast:true});
  assert.equal(result.snowRisk,true,countryCode);
  assert.equal(result.unsuitable,true,countryCode);
 }
});
test("freezing threshold remains active even when daily snowfall is climatological only",()=>{
 const result=assessDailyEnvironmentalUnsuitability({countryCode:"KR",lowTemp:0,snowfall:1.2,actualForecast:false});
 assert.deepEqual(result,{freezingRisk:true,snowRisk:false,unsuitable:true});
});

test("missing minimum temperature blocks a daily playable classification in all eight countries",()=>{
 for(const countryCode of countries){
  assert.equal(hasRequiredEnvironmentalSafetyData({countryCode,lowTemp:null,weatherCodes:[0],actualForecast:true}),false,countryCode);
  assert.equal(hasRequiredEnvironmentalSafetyData({countryCode,lowTemp:0,weatherCodes:[0],actualForecast:true}),true,countryCode);
 }
});

test("Japan and Korea require an actual forecast weather code to assess snow risk",()=>{
 for(const countryCode of ["JP","KR"]){
  assert.equal(hasRequiredEnvironmentalSafetyData({countryCode,lowTemp:4,weatherCodes:[null],actualForecast:true}),false,countryCode);
  assert.equal(hasRequiredEnvironmentalSafetyData({countryCode,lowTemp:4,weatherCodes:[],actualForecast:true}),false,countryCode);
  assert.equal(hasRequiredEnvironmentalSafetyData({countryCode,lowTemp:4,weatherCodes:["71"],actualForecast:true}),true,countryCode);
 }
});

test("the other six countries do not require a snow weather code",()=>{
 for(const countryCode of countries.filter(code=>!["JP","KR"].includes(code))){
  assert.equal(hasRequiredEnvironmentalSafetyData({countryCode,lowTemp:4,weatherCodes:[null],actualForecast:true}),true,countryCode);
 }
});

test("positive snowfall amount triggers Japan and Korea safety override",()=>{
 assert.equal(assessEnvironmentalUnsuitability({countryCode:"JP",lowTemp:4,snowfall:0.1}).snowRisk,true);
 assert.equal(assessEnvironmentalUnsuitability({countryCode:"KR",lowTemp:4,snowfall:0.1}).unsuitable,true);
 assert.equal(assessEnvironmentalUnsuitability({countryCode:"TH",lowTemp:4,snowfall:0.1}).snowRisk,false);
});
test("zero and subzero daily minimum temperatures are unsuitable",()=>{
 assert.equal(assessEnvironmentalUnsuitability({countryCode:"JP",lowTemp:0}).freezingRisk,true);
 assert.equal(assessEnvironmentalUnsuitability({countryCode:"ID",lowTemp:-0.1}).unsuitable,true);
});
