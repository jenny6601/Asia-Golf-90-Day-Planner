import test from "node:test";
import assert from "node:assert/strict";
import {selectDaytimeHourly,summarizeDaytimeHourly,summarizeForecaThreeHourlyDaytime,selectForecaDaytimeIntervals,formatForecaIntervalLabel} from "../assets/js/daytime-weather.js";

test("hourly selection uses local 09:00 inclusive and 15:00 exclusive boundaries",()=>{
 const rows=Array.from({length:24},(_,h)=>({time:`2026-12-01T${String(h).padStart(2,"0")}:00:00`}));
 const selected=selectDaytimeHourly(rows);
 assert.equal(selected.length,6);
 assert.equal(selected[0].time.slice(11,16),"09:00");
 assert.equal(selected.at(-1).time.slice(11,16),"14:00");
});

test("hourly summary uses daytime-only rain and temperature",()=>{
 const rows=Array.from({length:24},(_,h)=>({time:`2026-12-01T${String(h).padStart(2,"0")}:00:00`,precipitationMm:h>=9&&h<15?0.5:9,precipitationProbabilityPct:h>=9&&h<15?30:99,temperatureC:h}));
 const result=summarizeDaytimeHourly(rows,{date:"2026-12-01"});
 assert.equal(result.status,"available");
 assert.equal(result.daytimeRainfallMm,3);
 assert.equal(result.daytimeRainProbabilityReferencePct,30);
 assert.equal(result.daytimeTemperatureMinC,9);
 assert.equal(result.daytimeTemperatureMaxC,14);
});

test("Foreca 3-hourly summary maps exact intervals to 09:00-15:00",()=>{
 const rows=[6,9,12,15,18].map((hour,i)=>({time:`2026-12-01T${String(hour).padStart(2,"0")}:00:00+09:00`,precipitationAccumulationPeriodHours:3,precipitationMm:0.4,precipitationProbabilityPct:[10,45,25,70,99][i]}));
 const result=summarizeForecaThreeHourlyDaytime(rows,{date:"2026-12-01"});
 assert.equal(result.status,"available");
 assert.equal(result.intervalsReturned,2);
 assert.equal(result.daytimeRainfallMm,0.8);
 assert.equal(result.daytimeRainProbabilityReferencePct,70);
 assert.deepEqual(result.intervalEndTimes,["12:00","15:00"]);
 assert.match(result.probabilityInterpretation,/不是整日事件機率/);
});

test("Foreca UTC+8 grid reports overlap references without fabricating 09:00-15:00 rainfall",()=>{
 const rows=[8,11,14,17].map(hour=>({time:`2026-12-01T${String(hour).padStart(2,"0")}:00:00+08:00`,precipitationAccumulationPeriodHours:3,precipitationMm:0.5,precipitationProbabilityPct:40}));
 const result=summarizeForecaThreeHourlyDaytime(rows,{date:"2026-12-01"});
 assert.equal(result.status,"interval_reference_only");
 assert.equal(result.daytimeRainfallMm,null);
 assert.equal(result.intervalsReturned,3);
 assert.equal(result.daytimeRainProbabilityReferencePct,40);
});

// Regression coverage for Foreca 3-hour periods that cross the daytime boundaries.
test("Foreca App display keeps only 3-hour intervals overlapping 09:00-15:00",()=>{
 const rows=[2,5,8,11,14,17,20].map(hour=>({
  time:`2026-12-01T${String(hour).padStart(2,"0")}:00:00+08:00`,
  precipitationAccumulationPeriodHours:3
 }));
 const selected=selectForecaDaytimeIntervals(rows,{date:"2026-12-01"});
 assert.deepEqual(selected.map(x=>x.time.slice(11,16)),["11:00","14:00","17:00"]);
 assert.deepEqual(selected.map(x=>formatForecaIntervalLabel(x.time)),["08:00–11:00","11:00–14:00","14:00–17:00"]);
});
