import test from "node:test";
import assert from "node:assert/strict";
import {selectDaytimeHourly,summarizeDaytimeHourly,summarizeForecaThreeHourlyDaytime} from "../assets/js/daytime-weather.js";

test("hourly selection uses local 06:00 inclusive and 18:00 exclusive boundaries",()=>{
 const rows=Array.from({length:24},(_,h)=>({time:`2026-12-01T${String(h).padStart(2,"0")}:00:00`}));
 const selected=selectDaytimeHourly(rows);
 assert.equal(selected.length,12);
 assert.equal(selected[0].time.slice(11,16),"06:00");
 assert.equal(selected.at(-1).time.slice(11,16),"17:00");
});

test("hourly summary uses daytime-only rain and temperature",()=>{
 const rows=Array.from({length:24},(_,h)=>({time:`2026-12-01T${String(h).padStart(2,"0")}:00:00`,precipitationMm:h>=6&&h<18?0.5:9,precipitationProbabilityPct:h>=6&&h<18?30:99,temperatureC:h}));
 const result=summarizeDaytimeHourly(rows,{date:"2026-12-01"});
 assert.equal(result.status,"available");
 assert.equal(result.daytimeRainfallMm,6);
 assert.equal(result.daytimeRainProbabilityReferencePct,30);
 assert.equal(result.daytimeTemperatureMinC,6);
 assert.equal(result.daytimeTemperatureMaxC,17);
});

test("Foreca 3-hourly probability is a daytime reference maximum, not a fabricated daily probability",()=>{
 const rows=[6,9,12,15,18].map((hour,i)=>({time:`2026-12-01T${String(hour).padStart(2,"0")}:00:00+08:00`,precipitationAccumulationPeriodHours:3,precipitationMm:0.4,precipitationProbabilityPct:[10,45,25,70,99][i]}));
 const result=summarizeForecaThreeHourlyDaytime(rows,{date:"2026-12-01"});
 assert.equal(result.status,"available");
 assert.equal(result.intervalsReturned,4);
 assert.equal(result.daytimeRainfallMm,1.6);
 assert.equal(result.daytimeRainProbabilityReferencePct,99);
 assert.deepEqual(result.records.map(x=>Number(x.time.slice(11,13))),[9,12,15,18]);
 assert.match(result.probabilityInterpretation,/不是整日事件機率/);
});

test("Foreca daytime summary rejects arbitrary four timestamps and missing required end slots",()=>{
 const rows=[8,11,14,17].map(hour=>({time:`2026-12-01T${String(hour).padStart(2,"0")}:00:00+08:00`,precipitationAccumulationPeriodHours:3,precipitationMm:0.5,precipitationProbabilityPct:40}));
 const result=summarizeForecaThreeHourlyDaytime(rows,{date:"2026-12-01"});
 assert.equal(result.status,"incomplete");
 assert.equal(result.daytimeRainfallMm,null);
 assert.equal(result.intervalsReturned,0);
});
