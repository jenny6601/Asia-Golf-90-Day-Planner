import test from "node:test";
import assert from "node:assert/strict";
import {assessEnvironmentalUnsuitability,hasRequiredEnvironmentalSafetyData} from "../assets/js/playability-rules.js";

test("Japan and Korea require long-range snowfall climatology before a date is considered safe",()=>{
 for(const countryCode of ["JP","KR"]){
  assert.equal(hasRequiredEnvironmentalSafetyData({countryCode,lowTemp:8,requireSnowData:true,snowfallDayFrequency:12}),true);
  assert.equal(hasRequiredEnvironmentalSafetyData({countryCode,lowTemp:8,requireSnowData:true,snowfallDayFrequency:null}),false);
 }
});

test("any historical snowfall-day frequency is a long-range hard exclusion for Japan and Korea",()=>{
 for(const countryCode of ["JP","KR"]){
  assert.equal(assessEnvironmentalUnsuitability({countryCode,lowTemp:8,snowfallDayFrequency:0}).snowRisk,false);
  assert.equal(assessEnvironmentalUnsuitability({countryCode,lowTemp:8,snowfallDayFrequency:0.1}).snowRisk,true);
 }
});

test("snowfall climatology is not applied to the other six countries",()=>{
 for(const countryCode of ["CN","VN","TH","MY","SG","ID"]){
  assert.equal(hasRequiredEnvironmentalSafetyData({countryCode,lowTemp:8,requireSnowData:true,snowfallDayFrequency:null}),true);
  assert.equal(assessEnvironmentalUnsuitability({countryCode,lowTemp:8,snowfallDayFrequency:80}).snowRisk,false);
 }
});

test("minimum temperature at or below zero remains a hard exclusion in all eight countries",()=>{
 for(const countryCode of ["JP","KR","CN","VN","TH","MY","SG","ID"]){
  assert.equal(assessEnvironmentalUnsuitability({countryCode,lowTemp:0}).freezingRisk,true);
  assert.equal(assessEnvironmentalUnsuitability({countryCode,lowTemp:0}).unsuitable,true);
 }
});

test("short-range Japan and Korea require an actual forecast weather code",()=>{
 for(const countryCode of ["JP","KR"]){
  assert.equal(hasRequiredEnvironmentalSafetyData({countryCode,lowTemp:8,actualForecast:true,weatherCodes:[71]}),true);
  assert.equal(hasRequiredEnvironmentalSafetyData({countryCode,lowTemp:8,actualForecast:true,weatherCodes:[]}),false);
  assert.equal(assessEnvironmentalUnsuitability({countryCode,lowTemp:8,weatherCodes:[71]}).snowRisk,true);
 }
});
