import test from "node:test";
import assert from "node:assert/strict";
import { buildEightCountrySnapshotRecord } from "../assets/js/eight-country-snapshot.js";

const base = {
  countryCode: "JP", countryNameZh: "日本", subregionId: "JP-TEST",
  subregionLabel: "測試分區", representativeCourseId: "jp-test",
  representativeCourseName: "Test Course",
  representativePoint: { latitude: 35, longitude: 139 },
  timezone: "Asia/Tokyo", retrievedAt: "2026-11-30T00:00:00.000Z",
  asOfLocalDate: "2026-11-30",
  forecastDaily: {
    time: ["2026-11-30", "2026-12-01"],
    precipitation_probability_max: [10, null],
    precipitation_sum: [0, 1],
    temperature_2m_min: [8, 7],
    temperature_2m_max: [16, 15],
    weather_code: [71, 3],
    snowfall_sum: [0, 0],
    snow_depth_mean: [0, 0]
  },
  seasonal: {
    provider: "Open-Meteo Seasonal Forecast API",
    model: "ECMWF seasonal seamless",
    weekly: { time: ["2026-12-01"], precipitation_efi: [0.2] },
    monthly: { time: ["2026-12-01"], precipitation_mean: [4] }
  },
  historicalDays: [{ date: "2026-12-17", rainFrequency: 20, rainMean: 1, highMean: 18, lowMean: 9, highP90: 22, lowP10: 5, snowfallMeanCm: 0.1, snowfallDayFrequency: 2 }],
  outlook: [{ date: "2026-12-17", lead: 18, band: "D17-D45", highEstimate: 18, lowEstimate: 9, rainEstimate: 1, rainChanceEstimate: 20, rainP10Estimate: 0.2, rainP90Estimate: 8, temperatureUncertainty: { high: { low: 16.5, high: 19.5 }, low: { low: 7.8, high: 10.2 }, wideningFactor: 1, method: "historical-standard-deviation-envelope-not-calibrated-forecast-interval" }, temperatureHistoricalReference: { highP90: 22, lowP10: 5, referencePeriod: "1991-2020", method: "31-day-average-of-daily-era5-climatological-percentiles-not-forecast-interval" }, confidenceScoreMeaning: "資料來源與樣本覆蓋指標，不代表經驗證的逐日預報準確率", sourceType: "seasonal-plus-historical-estimate", historical: { rainSampleYears: 30, temperatureSampleYears: 30 } }]
};

test("Japan/Korea snapshot retains snow fields and missing values as null", () => {
  const record = buildEightCountrySnapshotRecord(base);
  assert.deepEqual(record.forecast.daily.fields.snowfall_sum, [0, 0]);
  assert.deepEqual(record.forecast.daily.fields.precipitation_probability_max, [10, null]);
  assert.equal(record.quality.snowRuleApplies, true);
  assert.equal(record.providerIssueTime, null);
  const december = record.monthlyAssessment.find(month => month.month === "2026-12");
  assert.equal(december.dailyGrades.find(day => day.date === "2026-12-17").grade, 1);
  assert.ok(december.summary.expectedDays > december.summary.validDays);
  assert.equal(december.summary.label, "資料不足");
});

test("other six countries do not include snowfall fields or snow-based historical metrics", () => {
  const record = buildEightCountrySnapshotRecord({ ...base, countryCode: "VN" });
  assert.equal("snowfall_sum" in record.forecast.daily.fields, false);
  assert.equal("snow_depth_mean" in record.forecast.daily.fields, false);
  assert.equal(record.historicalClimateReference.days[0].snowfallMeanCm, null);
  assert.equal(record.historicalClimateReference.days[0].highP90, 22);
  assert.equal(record.historicalClimateReference.days[0].lowP10, 5);
  assert.equal(record.quality.snowRuleApplies, false);
  assert.equal(record.monthlyAssessment.find(month => month.month === "2026-12").dailyGrades.find(day => day.date === "2026-12-17").grade, 1);
});

test("a provider-partial D16 does not invalidate complete D01-D15 coverage", () => {
  const time = Array.from({ length: 16 }, (_, index) =>
    new Date(Date.UTC(2026, 10, 30 + index, 12)).toISOString().slice(0, 10));
  const values = Array(16).fill(1);
  const record = buildEightCountrySnapshotRecord({
    ...base,
    forecastDaily: {
      time,
      precipitation_probability_max: values,
      precipitation_sum: [...values.slice(0, 15), null],
      temperature_2m_min: values,
      temperature_2m_max: values,
      weather_code: values,
      snowfall_sum: [...values.slice(0, 15), null],
      snow_depth_mean: [...values.slice(0, 15), null]
    }
  });
  assert.equal(record.quality.forecastFirst15DaysComplete, true);
  assert.equal(record.quality.forecastDay16HasMissingValues, true);
  assert.equal(record.quality.forecastDailyFieldsComplete, false);
  assert.equal(record.forecast.daily.fields.precipitation_sum[15], null);
});

test("snapshot keeps seasonal estimate separate from daily forecast and history", () => {
  const record = buildEightCountrySnapshotRecord(base);
  assert.equal(record.longRangeEstimate.isDeterministicDailyForecast, false);
  assert.equal(record.forecast.horizonDays, 16);
  assert.equal(record.historicalClimateReference.isForecast, false);
  assert.equal(record.longRangeEstimate.days[0].sourceType, "seasonal-plus-historical-estimate");
});

test("invalid dates and unsupported countries are rejected", () => {
  assert.throws(() => buildEightCountrySnapshotRecord({ ...base, countryCode: "US" }), /Unsupported countryCode/);
  assert.throws(() => buildEightCountrySnapshotRecord({ ...base, asOfLocalDate: "2026-02-30" }), /asOfLocalDate/);
});

test("a daily forecast day with missing minimum temperature is omitted from monthly playability grades",()=>{
 const time=Array.from({length:16},(_,i)=>new Date(Date.UTC(2026,10,30+i,12)).toISOString().slice(0,10));
 const fields={
  time,
  precipitation_probability_max:Array(16).fill(10),
  precipitation_sum:Array(16).fill(0),
  temperature_2m_min:Array(16).fill(8),
  temperature_2m_max:Array(16).fill(16),
  weather_code:Array(16).fill(0)
 };
 fields.temperature_2m_min[15]=null;
 fields.weather_code[15]=null;
 for(const countryCode of ["JP","KR","CN","VN","TH","MY","SG","ID"]){
  const record=buildEightCountrySnapshotRecord({...base,countryCode,forecastDaily:fields});
  const date=time[15],month=record.monthlyAssessment.find(x=>x.month===date.slice(0,7));
  assert.equal(month.dailyGrades.some(day=>day.date===date),false,countryCode+" must not grade a day without minimum temperature");
 }
});

test("Japan and Korea require a forecast weather code before grading a daily forecast day",()=>{
 const time=Array.from({length:16},(_,i)=>new Date(Date.UTC(2026,10,30+i,12)).toISOString().slice(0,10));
 const fields={
  time,
  precipitation_probability_max:Array(16).fill(10),
  precipitation_sum:Array(16).fill(0),
  temperature_2m_min:Array(16).fill(8),
  temperature_2m_max:Array(16).fill(16),
  weather_code:Array(16).fill(0)
 };
 fields.weather_code[15]=null;
 for(const countryCode of ["JP","KR"]){
  const record=buildEightCountrySnapshotRecord({...base,countryCode,forecastDaily:fields});
  const date=time[15],month=record.monthlyAssessment.find(x=>x.month===date.slice(0,7));
  assert.equal(month.dailyGrades.some(day=>day.date===date),false,countryCode+" must not assume missing snow code means no snow");
 }
});


test("snapshot preserves long-range uncertainty ranges and confidence meaning",()=>{
 const record=buildEightCountrySnapshotRecord(base);
 const row=record.longRangeEstimate.days[0];
 assert.equal(row.rainP10Estimate,0.2);
 assert.equal(row.rainP90Estimate,8);
 assert.deepEqual(row.temperatureUncertainty.high,{low:16.5,high:19.5});
 assert.equal(row.temperatureUncertainty.wideningFactor,1);
 assert.deepEqual(row.temperatureHistoricalReference,{
  highP90:22,lowP10:5,referencePeriod:"1991-2020",
  method:"31-day-average-of-daily-era5-climatological-percentiles-not-forecast-interval"
 });
 assert.match(row.confidenceScoreMeaning,/不代表經驗證/);
});
