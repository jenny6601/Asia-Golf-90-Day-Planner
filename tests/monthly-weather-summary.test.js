import test from "node:test";
import assert from "node:assert/strict";
import { classifyMonthlyDay, summarizeMonthlyWeather } from "../assets/js/monthly-weather-summary.js";

test("classifies using available rainfall evidence without fabricating missing fields", () => {
  assert.deepEqual(classifyMonthlyDay({rainFrequency:20,rainAmount:0.4}), {grade:0,status:"適打",playable:true});
  assert.equal(classifyMonthlyDay({rainFrequency:20}).grade,0);
  assert.equal(classifyMonthlyDay({rainAmount:2.5}).grade,2);
  assert.equal(classifyMonthlyDay({}),null);
  assert.equal(classifyMonthlyDay({rainAmount:0.2,highTemp:34}).status,"不適");
});

test("monthly summary counts only future dates and reports coverage", () => {
  const days = [
    {date:"2026-11-27",grade:3},
    ...Array.from({length:10},(_,i)=>({date:`2026-12-${String(i+1).padStart(2,"0")}`,grade:i<9?0:3}))
  ];
  const result=summarizeMonthlyWeather(days,"2026-11-28",days.map(x=>x.date));
  assert.equal(result.validDays,10);
  assert.equal(result.counts.suitable,9);
  assert.equal(result.counts.poor,1);
  assert.equal(result.label,"整體適打");
});

test("insufficient valid coverage does not issue an overall verdict", () => {
  const result=summarizeMonthlyWeather([{date:"2026-12-01",grade:0}],"2026-11-28",Array.from({length:30},(_,i)=>`2026-12-${String(i+1).padStart(2,"0")}`));
  assert.equal(result.label,"資料不足");
});


test("wind is deliberately excluded from daily playability classification", () => {
  const baseline = classifyMonthlyDay({rainFrequency:20,rainAmount:0.4,highTemp:28});
  const withStrongWind = classifyMonthlyDay({rainFrequency:20,rainAmount:0.4,highTemp:28,windSpeed:45,windGust:70});
  assert.deepEqual(withStrongWind, baseline);
});

test("uses air temperature consistently and applies the heat threshold above 33 C", () => {
  assert.equal(classifyMonthlyDay({rainFrequency:20,rainAmount:0.4,highTemp:33}).status,"適打");
  assert.equal(classifyMonthlyDay({rainFrequency:20,rainAmount:0.4,highTemp:33.1}).status,"不適");
});

test("falls back per metric when a higher-priority source has a missing value", async () => {
  const {firstAvailableMetric}=await import("../assets/js/monthly-weather-summary.js");
  assert.equal(firstAvailableMetric(null,42,35),42);
  assert.equal(firstAvailableMetric(undefined,NaN,28),28);
  assert.equal(firstAvailableMetric(null,undefined),null);
});


test("partial rainfall fields remain assessable without inventing the missing metric", () => {
  const { grade: frequencyOnly } = classifyMonthlyDay({ rainFrequency: 29, rainAmount: null, highTemp: 27 });
  const { grade: amountOnly } = classifyMonthlyDay({ rainFrequency: null, rainAmount: 1.5, highTemp: 27 });
  assert.equal(frequencyOnly, 0);
  assert.equal(amountOnly, 1);
  assert.equal(classifyMonthlyDay({ rainFrequency: null, rainAmount: null, highTemp: 27 }), null);
});

test("monthly coverage denominator includes all future calendar dates, not only returned rows", () => {
  const expected = Array.from({ length: 30 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);
  const rows = expected.slice(0, 14).map(date => ({ date, grade: 0 }));
  const result = summarizeMonthlyWeather(rows, "2026-11-28", expected);
  assert.equal(result.expectedDays, 30);
  assert.equal(result.validDays, 14);
  assert.equal(result.coverage, 14 / 30);
  assert.equal(result.label, "資料不足");
});

test("missing daily grades are excluded from all suitability counts", () => {
  const rows = [
    { date: "2026-12-01", grade: 0 },
    { date: "2026-12-02", grade: 2 },
    { date: "2026-12-03", grade: null },
    { date: "2026-12-04", grade: 4 }
  ];
  const result = summarizeMonthlyWeather(rows, "2026-11-28", rows.map(x => x.date));
  assert.equal(result.validDays, 2);
  assert.deepEqual(result.counts, { suitable: 1, watch: 1, poor: 0 });
  assert.equal(result.coverage, 0.5);
});


test("extreme heat remains assessable when rainfall metrics are unavailable", () => {
  assert.deepEqual(classifyMonthlyDay({rainFrequency:null,rainAmount:null,highTemp:34}), {grade:3,status:"不適",playable:false});
  assert.equal(classifyMonthlyDay({rainFrequency:null,rainAmount:null,highTemp:33}), null);
  assert.equal(classifyMonthlyDay({rainFrequency:null,rainAmount:null,highTemp:null}), null);
});

test("poor winter month verdict explains freezing and historical snowfall rather than blaming rainfall", () => {
  const days = Array.from({ length: 28 }, (_, i) => ({
    date: `2027-02-${String(i + 1).padStart(2, "0")}`,
    grade: 3,
    freezingRisk: true,
    lowTemp: -6.9,
    historicalSnowFrequency: 50.9,
    chance: 8,
    amount: 0.3
  }));
  const result = summarizeMonthlyWeather(days, "2027-02-01", days.map(day => day.date));
  assert.equal(result.label, "不優先安排");
  assert.match(result.description, /低溫不利（28天最低溫≤0°C）/);
  assert.match(result.description, /歷史同期降雪日比例約51%，降雪風險偏高/);
  assert.doesNotMatch(result.description, /明顯降雨/);
});

test("a fully closed representative course is labelled winter closure", () => {
  const days = Array.from({ length: 28 }, (_, i) => ({
    date: `2027-02-${String(i + 1).padStart(2, "0")}`,
    grade: 3,
    status: "冬季休場",
    winterClosure: true
  }));
  const result = summarizeMonthlyWeather(days, "2027-02-01", days.map(day => day.date));
  assert.equal(result.label, "冬季休場");
  assert.equal(result.winterClosureDays, 28);
  assert.match(result.description, /代表球場本月全月處於官方公告的冬季休場期間/);
});

test("partial winter closure is disclosed in the monthly assessment", () => {
  const days = Array.from({ length: 10 }, (_, i) => ({
    date: `2027-02-${String(i + 1).padStart(2, "0")}`,
    grade: i < 4 ? 3 : 0,
    winterClosure: i < 4
  }));
  const result = summarizeMonthlyWeather(days, "2027-02-01", days.map(day => day.date));
  assert.equal(result.winterClosureDays, 4);
  assert.match(result.description, /另有 4 天為代表球場官方冬季休場日期/);
});


test("multi-source daily metrics use the median and ignore unavailable providers", async () => {
  const { medianAvailableMetric } = await import("../assets/js/monthly-weather-summary.js");
  assert.equal(medianAvailableMetric([24, 26, 25]), 25);
  assert.equal(medianAvailableMetric([24, 40]), 32);
  assert.equal(medianAvailableMetric([24, null, NaN]), 24);
  assert.equal(medianAvailableMetric([null, NaN]), null);
});
