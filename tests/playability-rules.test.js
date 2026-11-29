import test from "node:test";
import assert from "node:assert/strict";
import {assessEnvironmentalUnsuitability,hasRequiredEnvironmentalSafetyData} from "../assets/js/playability-rules.js";

const countries=["JP","KR","CN","VN","TH","MY","SG","ID"];
const snowCodes=[71,73,75,77,85,86];

test("all eight countries are unsuitable at or below zero Celsius",()=>{
 for(const countryCode of countries){
  for(const lowTemp of [-8,-0.1,0]){
   assert.equal(assessEnvironmentalUnsuitability({countryCode,lowTemp}).unsuitable,true,countryCode+" "+lowTemp);
  }
  assert.equal(assessEnvironmentalUnsuitability({countryCode,lowTemp:0.1}).unsuitable,false,countryCode);
 }
});

test("any actual forecast snow code makes Japan and Korea unsuitable",()=>{
 for(const countryCode of ["JP","KR"]){
  for(const code of snowCodes){
   const result=assessEnvironmentalUnsuitability({countryCode,lowTemp:8,weatherCodes:[code]});
   assert.equal(result.snowRisk,true,countryCode+" code "+code);
   assert.equal(result.unsuitable,true);
  }
 }
});

test("snow codes do not trigger snow unsuitability in the other six countries",()=>{
 for(const countryCode of countries.filter(x=>!["JP","KR"].includes(x))){
  for(const code of snowCodes){
   assert.equal(assessEnvironmentalUnsuitability({countryCode,lowTemp:8,weatherCodes:[code]}).unsuitable,false,countryCode+" code "+code);
  }
 }
});

test("historical and seasonal estimates do not masquerade as daily snowfall forecasts",()=>{
 for(const countryCode of ["JP","KR"]){
  assert.equal(assessEnvironmentalUnsuitability({countryCode,lowTemp:8,weatherCodes:[]}).snowRisk,false);
 }
});

test("Japan and Korea actual forecast assessment requires a weather code and all countries require low temperature",()=>{
 for(const countryCode of countries){
  assert.equal(hasRequiredEnvironmentalSafetyData({countryCode,lowTemp:null,weatherCodes:[0],actualForecast:true}),false);
 }
 for(const countryCode of ["JP","KR"]){
  assert.equal(hasRequiredEnvironmentalSafetyData({countryCode,lowTemp:8,weatherCodes:[],actualForecast:true}),false);
  assert.equal(hasRequiredEnvironmentalSafetyData({countryCode,lowTemp:8,weatherCodes:[0],actualForecast:true}),true);
 }
 for(const countryCode of countries.filter(x=>!["JP","KR"].includes(x))){
  assert.equal(hasRequiredEnvironmentalSafetyData({countryCode,lowTemp:8,weatherCodes:[],actualForecast:true}),true);
 }
});

test("long-range daily estimates still apply the zero-degree rule without claiming daily snow",()=>{
 assert.equal(assessEnvironmentalUnsuitability({countryCode:"JP",lowTemp:0,weatherCodes:[]}).unsuitable,true);
 assert.equal(assessEnvironmentalUnsuitability({countryCode:"KR",lowTemp:4,weatherCodes:[]}).unsuitable,false);
});
