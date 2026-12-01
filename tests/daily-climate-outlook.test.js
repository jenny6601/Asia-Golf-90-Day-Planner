import test from "node:test";
import assert from "node:assert/strict";
import {buildDailyClimateOutlook} from "../assets/js/daily-climate-outlook.js";

const today="2026-11-26";
const history=(date,overrides={})=>({
 date,sampleYears:10,rainSampleYears:10,temperatureSampleYears:10,
 rainFrequency:30,rainMean:2,rainP10:0,rainP90:8,
 highMean:24,lowMean:17,highP90:28,lowP10:13,feelsLikeMinMeanC:14,feelsLikeMaxMeanC:22,highStd:1.5,lowStd:1.2,...overrides
});

test("builds every daily estimate from D17 through D90 with explicit horizon bands",()=>{
 const rows=buildDailyClimateOutlook({},[history("2026-12-14")],today,90);
 assert.equal(rows.length,74);
 assert.equal(rows[0].date,"2026-12-12");
 assert.equal(rows[0].lead,17);
 assert.equal(rows[0].band,"D17–D45");
 assert.equal(rows[2].band,"D17–D45");
 assert.equal(rows[28].band,"D17–D45");
 assert.equal(rows[29].band,"D46–D90");
 assert.equal(rows[30].band,"D46–D90");
 assert.equal(rows.at(-1).lead,90);
 assert.equal(rows.at(-1).band,"D46–D90");
 assert.equal(rows[0].rainProbability,null);
});

test("D17-D45 weekly seasonal signals adjust historical rain frequency and temperature",()=>{
 const payload={
  weekly:{time:["2026-12-14"],precipitation_efi:[0.9],precipitation_anomaly_gt0:[80],precipitation_mean:[9],precipitation_anomaly:[4],temperature_2m_anomaly:[1.2],wind_speed_10m_mean:[6]},
  monthly:{time:["2026-12-01"],precipitation_mean:[180],precipitation_anomaly:[30],temperature_2m_anomaly:[0.8],wind_speed_10m_mean:[4]}
 };
 const row=buildDailyClimateOutlook(payload,[history("2026-12-14")],today,90).find(x=>x.date==="2026-12-14");
 assert.ok(row.rainChanceEstimate>30);
 assert.ok(row.highEstimate>24);
 assert.ok(row.lowEstimate>17);
 assert.ok(Math.abs(row.windMeanEstimate - 5.56) < 0.02);
 assert.equal(row.seasonal.precipitationEfi,0.9);
 assert.ok(row.rainEstimate>2);
 assert.ok(row.confidenceScore<=85);
 assert.notEqual(row.confidence,"高");
});

test("D46-D90 uses monthly signals and excludes weekly signals",()=>{
 const payload={weekly:{time:["2026-12-14"],precipitation_efi:[0.9],precipitation_anomaly_gt0:[90],precipitation_mean:[9],precipitation_anomaly:[4],temperature_2m_anomaly:[2]},monthly:{time:["2027-01-01"],precipitation_mean:[120],precipitation_anomaly:[-20],temperature_2m_anomaly:[-1],wind_speed_10m_mean:[3]}};
 const row=buildDailyClimateOutlook(payload,[history("2027-01-10")],today,90).find(x=>x.date==="2027-01-10");
 assert.equal(row.lead,46);
 assert.equal(row.band,"D46–D90");
 assert.equal(row.seasonal.precipitationEfi,null);
 assert.equal(row.seasonal.temperatureAnomaly,-1);
 assert.ok(row.highEstimate<24);
});

test("missing historical observations stay missing instead of becoming dry weather",()=>{
 const [row]=buildDailyClimateOutlook({},[],today,90);
 assert.equal(row.highEstimate,null);
 assert.equal(row.lowEstimate,null);
 assert.equal(row.rainEstimate,null);
 assert.equal(row.rainChanceEstimate,null);
 assert.equal(row.sourceType,"insufficient-data");
 assert.equal(row.confidence,"資料不足");
});

test("does not label estimated wet-day frequency as deterministic rain probability",()=>{
 const row=buildDailyClimateOutlook({},[history("2026-12-14")],today,90).find(x=>x.date==="2026-12-14");
 assert.match(row.rainChanceLabel,/非逐日降雨機率/);
 assert.equal(row.rainProbability,null);
});

test("validates date and requested horizon",()=>{
 assert.throws(()=>buildDailyClimateOutlook({},[],"bad-date",90),/YYYY-MM-DD/);
 assert.throws(()=>buildDailyClimateOutlook({},[],today,16),/between 17 and 120/);
});


test("historical feels-like low and high ranges receive the seasonal temperature adjustment",()=>{
 const payload={weekly:{time:["2026-12-14"],temperature_2m_anomaly:[1.2]}};
 const row=buildDailyClimateOutlook(payload,[history("2026-12-14")],today,90).find(x=>x.date==="2026-12-14");
 assert.equal(row.feelsLikeMinEstimateC,15.2);
 assert.equal(row.feelsLikeMaxEstimateC,23.2);
 assert.equal(row.fieldQuality.feelsLike,"historical-apparent-temperature-plus-seasonal-temperature-adjustment");
});

test("history-only climatology cannot receive a medium-low forecast confidence label",()=>{
 const row=buildDailyClimateOutlook({},[history("2026-12-14",{sampleYears:30,rainSampleYears:30,temperatureSampleYears:30})],today,90).find(x=>x.date==="2026-12-14");
 assert.equal(row.sourceType,"historical-climate-reference");
 assert.ok(row.confidenceScore<68);
 assert.notEqual(row.confidence,"中低");
});

test("usable weekly or monthly seasonal evidence raises long-range confidence without reaching high",()=>{
 const baseline=history("2026-12-14",{sampleYears:30,rainSampleYears:30,temperatureSampleYears:30});
 const historicalOnly=buildDailyClimateOutlook({},[baseline],today,90).find(x=>x.date==="2026-12-14");
 const withSignal=buildDailyClimateOutlook({
  weekly:{time:["2026-12-14"],precipitation_efi:[0.6],precipitation_mean:[8],precipitation_anomaly:[2],temperature_2m_anomaly:[0.5]},
  monthly:{time:["2026-12-01"],precipitation_mean:[160],precipitation_anomaly:[20]}
 },[baseline],today,90).find(x=>x.date==="2026-12-14");
 assert.ok(withSignal.confidenceScore>historicalOnly.confidenceScore);
 assert.ok(withSignal.confidenceScore<=75);
 assert.notEqual(withSignal.confidence,"高");
});


test("D17-D45 blends weekly and monthly anomalies with a smooth lead-time fade",()=>{
 const payload={
  weekly:{time:["2026-12-12","2027-01-05"],temperature_2m_anomaly:[2,2],precipitation_mean:[100,100],precipitation_anomaly:[50,50]},
  monthly:{time:["2026-12-01","2027-01-01"],temperature_2m_anomaly:[0,0],precipitation_mean:[80,80],precipitation_anomaly:[0,0]}
 };
 const rows=buildDailyClimateOutlook(payload,[
  history("2026-12-12"),history("2027-01-09")
 ],today,45);
 const early=rows.find(row=>row.date==="2026-12-12");
 const later=rows.find(row=>row.date==="2027-01-09");
 assert.ok(early.seasonal.temperatureAnomaly>later.seasonal.temperatureAnomaly);
 assert.ok(early.seasonal.temperatureAnomaly<2);
 assert.ok(later.seasonal.temperatureAnomaly>0);
 assert.ok(early.seasonal.weeklyWeight>later.seasonal.weeklyWeight);
 assert.ok(early.seasonal.precipitationAnomaly>later.seasonal.precipitationAnomaly);
});

test("D17-D45 still uses monthly seasonal values when weekly signals are unavailable",()=>{
 const payload={monthly:{time:["2026-12-01"],temperature_2m_anomaly:[1],precipitation_mean:[120],precipitation_anomaly:[20]}};
 const row=buildDailyClimateOutlook(payload,[history("2026-12-14")],today,45)
  .find(item=>item.date==="2026-12-14");
 assert.equal(row.seasonal.temperatureAnomaly,1);
 assert.equal(row.seasonal.weeklyWeight,0);
 assert.ok(row.highEstimate>24);
});


test("D46-D90 interpolates monthly anomalies smoothly between monthly midpoints",()=>{
 const payload={monthly:{
  time:["2027-01-01","2027-02-01","2027-03-01"],
  temperature_2m_anomaly:[0,2,4],
  precipitation_mean:[80,120,160],
  precipitation_anomaly:[0,20,40]
 }};
 const rows=buildDailyClimateOutlook(payload,[
  history("2027-01-20"),history("2027-02-10")
 ],today,90);
 const jan=rows.find(row=>row.date==="2027-01-20");
 const feb=rows.find(row=>row.date==="2027-02-10");
 assert.equal(jan.band,"D46–D90");
 assert.equal(feb.band,"D46–D90");
 assert.ok(jan.seasonal.temperatureAnomaly>0);
 assert.ok(jan.seasonal.temperatureAnomaly<2);
 assert.ok(feb.seasonal.temperatureAnomaly>jan.seasonal.temperatureAnomaly);
 assert.ok(feb.seasonal.temperatureAnomaly<2);
 assert.ok(feb.seasonal.precipitationAnomaly>jan.seasonal.precipitationAnomaly);
 assert.equal(jan.seasonal.weeklyWeight,0);
 assert.equal(feb.seasonal.weeklyWeight,0);
});


test("temperature reference envelopes use historical P90/P10 without invented lead-time widening",()=>{
 const rows=buildDailyClimateOutlook({},[
  history("2026-12-12",{highStd:1.5,lowStd:1.2,rainP10:0.2,rainP90:8}),
  history("2027-02-23",{highStd:1.5,lowStd:1.2,rainP10:0.2,rainP90:8})
 ],today,90);
 const near=rows.find(row=>row.lead===17);
 const far=rows.find(row=>row.lead===90);
 assert.equal(near.temperatureUncertainty.wideningFactor,1);
 assert.equal(far.temperatureUncertainty.wideningFactor,1);
 assert.deepEqual(near.temperatureUncertainty.high,{low:24,high:28});
 assert.deepEqual(far.temperatureUncertainty.high,{low:24,high:28});
 assert.deepEqual(near.temperatureUncertainty.low,{low:13,high:17});
 assert.deepEqual(far.temperatureUncertainty.low,{low:13,high:17});
 assert.equal(near.rainP10Estimate,0.2);
 assert.equal(near.rainP90Estimate,8);
 assert.match(near.temperatureUncertainty.method,/historical-percentile-reference-not-probabilistic-forecast-interval/);
 assert.match(near.confidenceScoreMeaning,/不代表經驗證/);
});

test("temperature reference bounds stay null when historical percentiles are unavailable",()=>{
 const row=buildDailyClimateOutlook({},[
  history("2026-12-12",{highP90:null,lowP10:null,highStd:null,lowStd:null,rainP10:null,rainP90:null})
 ],today,90).find(item=>item.lead===17);
 assert.equal(row.temperatureUncertainty.high,null);
 assert.equal(row.temperatureUncertainty.low,null);
 assert.equal(row.rainP10Estimate,null);
 assert.equal(row.rainP90Estimate,null);
});


test("historical temperature P90/P10 references are exposed separately from forecast uncertainty",()=>{
 const payload={weekly:{time:["2026-12-14"],temperature_2m_anomaly:[1.2]}};
 const row=buildDailyClimateOutlook(payload,[history("2026-12-14")],today,90)
  .find(item=>item.date==="2026-12-14");
 assert.deepEqual(row.temperatureHistoricalReference,{
  highP90:28,lowP10:13,referencePeriod:"1991-2020",
  method:"31-day-average-of-daily-era5-climatological-percentiles-not-forecast-interval"
 });
 assert.equal(row.highEstimate,25.2);
 assert.equal(row.lowEstimate,18.2);
 assert.equal(row.temperatureUncertainty.high.high,29.2);
 assert.equal(row.temperatureUncertainty.high.low,25.2);
 assert.equal(row.temperatureUncertainty.low.low,14.2);
 assert.equal(row.temperatureUncertainty.low.high,18.2);
 assert.notEqual(row.temperatureHistoricalReference.highP90,row.temperatureUncertainty.high.high);
});

test("historical temperature percentile references remain null when source values are absent",()=>{
 const row=buildDailyClimateOutlook({},[
  history("2026-12-14",{highP90:null,lowP10:null})
 ],today,90).find(item=>item.date==="2026-12-14");
 assert.equal(row.temperatureHistoricalReference.highP90,null);
 assert.equal(row.temperatureHistoricalReference.lowP10,null);
});

test("D17-D45 evidence score distinguishes weekly-plus-monthly evidence from D46-D90 monthly-only evidence",()=>{
 const baseline=history("2026-12-12",{sampleYears:30,rainSampleYears:30,temperatureSampleYears:30});
 const payload={
  weekly:{
   time:["2026-12-12"],precipitation_mean:[100],precipitation_anomaly:[20],
   precipitation_efi:[0.5],precipitation_anomaly_gt0:[65],
   temperature_2m_anomaly:[0.8],wind_speed_10m_mean:[4]
  },
  monthly:{
   time:["2026-12-01","2027-01-01","2027-02-01"],
   precipitation_mean:[100,110,120],precipitation_anomaly:[10,10,10],
   temperature_2m_anomaly:[0.5,0.6,0.7],
   cloud_cover_anomaly:[2,3,4],sunshine_duration_anomaly:[1,1,1]
  }
 };
 const d17=buildDailyClimateOutlook(payload,[baseline],today,90).find(x=>x.lead===17);
 const d46=buildDailyClimateOutlook(payload,[history("2027-01-10",{sampleYears:30,rainSampleYears:30,temperatureSampleYears:30})],today,90).find(x=>x.lead===46);
 assert.ok(d17.confidenceScore>d46.confidenceScore);
 assert.ok(d17.confidenceScore<=67);
 assert.ok(d46.confidenceScore<=67);
 assert.match(d17.confidenceScoreMeaning,/不代表經驗證/);
 assert.equal(d17.confidenceScoreMeaning,d46.confidenceScoreMeaning);
});


test("D46-D90 applies separate SEAS5 24-hour maximum and minimum temperature anomalies",()=>{
 const payload={monthly:{
  time:["2027-01-01"],
  temperature_2m_anomaly:[1],
  temperature_max24h_2m_anomaly:[2],
  temperature_min24h_2m_anomaly:[-1]
 }};
 const row=buildDailyClimateOutlook(payload,[history("2027-01-10")],today,90)
  .find(item=>item.lead===46);
 assert.equal(row.highEstimate,26);
 assert.equal(row.lowEstimate,16);
 assert.equal(row.feelsLikeMaxEstimateC,24);
 assert.equal(row.feelsLikeMinEstimateC,13);
 assert.deepEqual(row.temperatureUncertainty.high,{low:26,high:30});
 assert.deepEqual(row.temperatureUncertainty.low,{low:12,high:16});
 assert.equal(row.seasonal.temperatureAnomaly,1);
 assert.equal(row.seasonal.temperatureHighAnomaly,2);
 assert.equal(row.seasonal.temperatureLowAnomaly,-1);
 assert.equal(row.seasonal.temperatureAdjustmentMethod,"separate-monthly-24h-high-low-anomalies");
 assert.equal(row.fieldQuality.temperature,"historical-plus-separate-monthly-extrema-adjustment");
});

test("D17-D45 retains the established shared 2 m temperature anomaly even when monthly extrema fields exist",()=>{
 const payload={
  weekly:{time:["2026-12-12"],temperature_2m_anomaly:[0.5]},
  monthly:{
   time:["2026-12-01"],
   temperature_2m_anomaly:[1],
   temperature_max24h_2m_anomaly:[3],
   temperature_min24h_2m_anomaly:[-2]
  }
 };
 const row=buildDailyClimateOutlook(payload,[history("2026-12-12")],today,90)
  .find(item=>item.lead===17);
 assert.equal(row.seasonal.temperatureHighAnomaly,null);
 assert.equal(row.seasonal.temperatureLowAnomaly,null);
 assert.equal(row.highEstimate,row.lowEstimate+7);
 assert.equal(row.seasonal.temperatureAdjustmentMethod,"shared-2m-temperature-anomaly");
});
