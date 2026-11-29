import test from "node:test";
import assert from "node:assert/strict";
import {buildRegionalForecastSnapshot,DAILY_FORECAST_FIELDS,SNOW_FORECAST_FIELDS,isOkinawaLiveValidationExcluded} from "../assets/js/forecast-snapshot-schema.js";

function payload(days=16, includeSnow=true) {
  const time=Array.from({length:days},(_,i)=>new Date(Date.UTC(2026,10,30+i,12)).toISOString().slice(0,10));
  const daily={time};
  for(const field of DAILY_FORECAST_FIELDS)daily[field]=time.map(()=>field==="weather_code"?1:field.includes("probability")?20:field.includes("temperature")?24:0.2);
  if(includeSnow)for(const field of SNOW_FORECAST_FIELDS)daily[field]=time.map(()=>0);
  return {timezone:"Asia/Tokyo",latitude:43,longitude:141,elevation:20,generationtime_ms:0.5,daily,daily_units:{}};
}
const base={subregion:"JP-HKD-SAPPORO",countryCode:"JP",timezone:"Asia/Tokyo",representativePoint:{latitude:43,longitude:141},retrievedAt:"2026-11-30T01:00:00.000Z",payload:payload()};
test("creates a complete regional forecast snapshot and retains snow fields for Japan",()=>{
 const result=buildRegionalForecastSnapshot(base);
 assert.equal(result.forecast.validDates.length,16);
 assert.equal(result.forecast.snowApplicable,true);
 assert.deepEqual(Object.keys(result.forecast.daily).slice(-2),SNOW_FORECAST_FIELDS);
 assert.equal(result.issueTime,null);
});
test("does not require or include snow fields outside Japan and Korea",()=>{
 const result=buildRegionalForecastSnapshot({...base,subregion:"VN-NORTH-HANOI",countryCode:"VN",timezone:"Asia/Ho_Chi_Minh",payload:{...payload(16,false),timezone:"Asia/Ho_Chi_Minh"}});
 assert.equal(result.forecast.snowApplicable,false);
 assert.equal("snowfall_sum" in result.forecast.daily,false);
});
test("rejects missing snow fields in Japan and Korea",()=>{
 assert.throws(()=>buildRegionalForecastSnapshot({...base,payload:payload(16,false)}),/snowfall_sum, snow_depth_mean/);
});
test("rejects misaligned arrays and invalid dates",()=>{
 const bad=payload();bad.daily.precipitation_sum.pop();
 assert.throws(()=>buildRegionalForecastSnapshot({...base,payload:bad}),/misaligned/);
 const invalid=payload();invalid.daily.time[0]="2026-02-30";
 assert.throws(()=>buildRegionalForecastSnapshot({...base,payload:invalid}),/valid local dates/);
});
test("preserves null forecast values instead of coercing them to zero",()=>{
 const p=payload();p.daily.precipitation_sum[0]=null;
 const result=buildRegionalForecastSnapshot({...base,payload:p});
 assert.equal(result.forecast.daily.precipitation_sum[0],null);
});

test("Okinawa is excluded from live validation while remaining in the regional registry",()=>{
 assert.equal(isOkinawaLiveValidationExcluded({countryCode:"JP",region:"沖繩",id:"JP-OKI-MAIN-NORTH"}),true);
 assert.equal(isOkinawaLiveValidationExcluded({countryCode:"JP",region:"北海道",id:"JP-HKD-SAPPORO"}),false);
 assert.equal(isOkinawaLiveValidationExcluded({countryCode:"KR",region:"沖繩",id:"KR-TEST"}),false);
});
