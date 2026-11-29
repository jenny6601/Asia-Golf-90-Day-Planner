import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {EXCLUDED_OKINAWA_LIVE_VALIDATION_IDS,partitionLiveValidationSubregions} from "../assets/js/live-validation-scope.js";

const registry=JSON.parse(readFileSync(new URL("../config/global/weather-subregions.json",import.meta.url),"utf8"));
const regions=registry.countries.flatMap(country=>(country.subregions||[]).map(region=>({...region,countryCode:country.countryCode})));

test("Okinawa five subregions are excluded only from live validation",()=>{
 const {included,excluded}=partitionLiveValidationSubregions(regions);
 assert.equal(regions.length,80);
 assert.equal(included.length,75);
 assert.equal(excluded.length,5);
 assert.deepEqual(excluded.map(x=>x.id).sort(),[...EXCLUDED_OKINAWA_LIVE_VALIDATION_IDS].sort());
 assert.ok(excluded.every(x=>x.countryCode==="JP"));
 assert.ok(included.every(x=>!EXCLUDED_OKINAWA_LIVE_VALIDATION_IDS.includes(x.id)));
});

test("non-Okinawa Japan and the other seven countries remain in live validation",()=>{
 const {included}=partitionLiveValidationSubregions(regions);
 for(const code of ["JP","KR","CN","VN","TH","MY","SG","ID"]){
  assert.ok(included.some(x=>x.countryCode===code),code+" must remain included");
 }
 assert.equal(included.filter(x=>x.countryCode==="JP").length,32);
});
