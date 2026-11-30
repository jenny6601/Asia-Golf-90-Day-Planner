import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {EXCLUDED_OKINAWA_LIVE_VALIDATION_IDS,partitionLiveValidationSubregions} from "../assets/js/live-validation-scope.js";

const registry=JSON.parse(readFileSync(new URL("../config/global/weather-subregions.json",import.meta.url),"utf8"));
const regions=registry.countries.flatMap(country=>(country.subregions||[]).map(region=>({...region,countryCode:country.countryCode})));

test("all 80 subregions, including all five Okinawa regions, are in live validation",()=>{
 const {included,excluded}=partitionLiveValidationSubregions(regions);
 assert.equal(regions.length,80);
 assert.equal(included.length,80);
 assert.equal(excluded.length,0);
 assert.deepEqual(EXCLUDED_OKINAWA_LIVE_VALIDATION_IDS,[]);
 const okinawa=included.filter(x=>x.id.startsWith("JP-OKI-"));
 assert.equal(okinawa.length,5);
 assert.ok(okinawa.every(x=>x.countryCode==="JP"));
});

test("all eight countries remain in live validation, including Okinawa",()=>{
 const {included}=partitionLiveValidationSubregions(regions);
 for(const code of ["JP","KR","CN","VN","TH","MY","SG","ID"]){
  assert.ok(included.some(x=>x.countryCode===code),code+" must remain included");
 }
 assert.equal(included.filter(x=>x.countryCode==="JP").length,37);
});
