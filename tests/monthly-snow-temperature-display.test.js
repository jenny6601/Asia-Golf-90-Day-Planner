import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

test("monthly calendar displays actual daily high and low temperatures",async()=>{
 const source=await readFile(new URL("../assets/js/app.js",import.meta.url),"utf8");
 assert.match(source,/highValue=isForecast\?avg\(actualEntries,"high"\):useSeasonal\?avg\(seasonalEntries,"highEstimate"\):avg\(historicalEntries,"highMean"\)/);
 assert.match(source,/lowValue=isForecast\?avg\(actualEntries,"low"\):useSeasonal\?avg\(seasonalEntries,"lowEstimate"\):avg\(historicalEntries,"lowMean"\)/);
 assert.match(source,/Number\.isFinite\(highValue\)\?highValue\.toFixed\(0\)\+"°":"—"/);
 assert.match(source,/Number\.isFinite\(lowValue\)\?lowValue\.toFixed\(0\)\+"°":"—"/);
});

test("Japan and Korea daily cards show snow only when evidence is available",async()=>{
 const source=await readFile(new URL("../assets/js/app.js",import.meta.url),"utf8");
 assert.match(source,/\["JP","KR"\]\.includes\(sampleCourses\[0\]\?\.countryCode\)/);
 assert.match(source,/有降雪｜不適打/);
 assert.match(source,/未見降雪訊號/);
 assert.match(source,/歷史同期降雪日比例/);
 assert.match(source,/historical\?\.snowfallDayFrequency/);
 assert.doesNotMatch(source,/降雪資料未提供（長期估計）/);
});

test("empty recommendation dates use the compact no-result label",async()=>{
 const source=await readFile(new URL("../assets/js/app.js",import.meta.url),"utf8");
 assert.ok(source.includes('const datesText=best.length?best.map(x=>Number(x.date.slice(8,10))+"日").join("、"):"無"'));
 assert.ok(source.includes('const allPlayableDatesText=playableDates.length?playableDates.map(x=>Number(x.slice(8,10))+"日").join("、"):"無"'));
 assert.ok(source.includes('const dateRange=preferredWindow?Number(preferredWindow.days[0].date.slice(5,7))'));
 assert.match(source,/const modelDescription="資料不足"/);
 assert.doesNotMatch(source,/最低溫 ≤0°C｜不適打/);
 assert.match(source,/最低溫 ≤0°C/);
});
