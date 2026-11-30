import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

test("monthly calendar displays actual daily high and low temperatures",async()=>{
 const source=await readFile(new URL("../assets/js/app.js",import.meta.url),"utf8");
 assert.match(source,/highValue=isForecast\?avg\(actualEntries,"high"\):useSeasonal\?avg\(seasonalEntries,"highEstimate"\):avg\(historicalEntries,"highMean"\)/);
 assert.match(source,/lowValue=isForecast\?avg\(actualEntries,"low"\):useSeasonal\?avg\(seasonalEntries,"lowEstimate"\):avg\(historicalEntries,"lowMean"\)/);
 assert.match(source,/"高 "\+highValue\.toFixed\(0\)\+"°"/);
 assert.match(source,/"低 "\+lowValue\.toFixed\(0\)\+"°"/);
});

test("Japan and Korea daily cards explicitly show snow evidence and long-range limitation",async()=>{
 const source=await readFile(new URL("../assets/js/app.js",import.meta.url),"utf8");
 assert.match(source,/\["JP","KR"\]\.includes\(sampleCourses\[0\]\?\.countryCode\)/);
 assert.match(source,/有降雪｜不適打/);
 assert.match(source,/未見降雪訊號/);
 assert.match(source,/降雪資料未提供（長期估計）/);
});

test("empty recommendation dates explain the exclusion or safety reason",async()=>{
 const source=await readFile(new URL("../assets/js/app.js",import.meta.url),"utf8");
 assert.match(source,/無推薦日期：\+"\+noRecommendationReason/);
 assert.match(source,/最低溫 ≤0°C/);
 assert.match(source,/日本／韓國有降雪/);
 assert.match(source,/缺少最低溫資料/);
});
