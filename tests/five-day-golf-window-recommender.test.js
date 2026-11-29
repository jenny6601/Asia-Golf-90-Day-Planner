import test from "node:test";
import assert from "node:assert/strict";
import { rankFiveDayGolfWindows } from "../assets/js/five-day-golf-window-recommender.js";

function makeRegion(){
 const today="2026-11-28";
 const periods=[
  {startDate:"2026-12-14",endDate:"2027-01-11",leadStart:17,leadEnd:45,periodType:"weekly",modelFamily:"ECMWF EC46",tendency:"偏乾訊號",historical:{rainFrequencyPct:20,meanDailyRainMm:1.2}},
  {startDate:"2027-01-12",endDate:"2027-02-25",leadStart:46,leadEnd:90,periodType:"monthly",modelFamily:"ECMWF SEAS5",tendency:"偏乾訊號",historical:{rainFrequencyPct:25,meanDailyRainMm:1.5}}
 ];
 const safetySignals=Array.from({length:74},(_,i)=>{
  const d=new Date(today+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+16+i);const date=d.toISOString().slice(0,10);
  return {date,fields:{temperature_2m_min:8,weather_code:2},snow:{snowRisk:false},safetyEvidence:{minimumTemperatureAvailable:true,snowEvidenceAvailable:true,dailySafetyAvailable:true}};
 });
 return {countryCode:"JP",subregionId:"okinawa-central",today,outlook:{periods},safetySignals,dailySignals:[
  {date:"2027-01-10",leadDay:44,available:true,model:"ECMWF EC46",fields:{precipitation_sum:0.2}},
  {date:"2027-01-11",leadDay:45,available:true,model:"ECMWF EC46",fields:{precipitation_sum:0.1}}
 ]};
}
const allRecommendations=result=>result.monthlyRecommendations.flatMap(month=>month.recommendations);
test("returns up to monthly Top 3 independently for each departure month",()=>{
 const result=rankFiveDayGolfWindows(makeRegion());
 assert.ok(result.monthlyRecommendations.length>=2);
 for(const month of result.monthlyRecommendations){
  assert.ok(month.recommendations.length<=3);
  assert.equal(new Set(month.recommendations.map(x=>x.startDate.slice(0,7))).size,1);
  assert.ok(month.recommendations.every(x=>x.startDate.slice(0,7)===month.month));
  for(const item of month.recommendations){
   assert.equal(item.travelDays,5);assert.equal(item.nights,4);assert.equal(item.golfDays,3);
   assert.equal(item.golfDates.length,3);assert.equal(item.days.length,3);
   assert.equal(item.departureLeadDay+1,item.days[0].leadDay);
  }
 }
 assert.equal(result.recommendedMonths,result.monthlyRecommendations.filter(x=>x.recommendations.length>0).length);
});
test("uses native EC46 daily rain only on D44-D45 and does not fabricate daily forecast fields",()=>{
 const result=rankFiveDayGolfWindows(makeRegion(),{minLeadDay:43,maxLeadDay:47,topN:3});
 const days=result.monthlyRecommendations.flatMap(x=>x.recommendations).flatMap(x=>x.days);
 const d44=days.find(x=>x.leadDay===44),d45=days.find(x=>x.leadDay===45);
 assert.equal(d44.ec46DailyRainMm,0.2);assert.equal(d45.ec46DailyRainMm,0.1);
 assert.equal(d44.modelFamily,"ECMWF EC46");
 assert.ok(days.filter(x=>x.leadDay!==44&&x.leadDay!==45).every(x=>x.ec46DailyRainMm===null));
 const nativeWindow=result.monthlyRecommendations.flatMap(x=>x.recommendations).find(x=>x.days.some(day=>day.leadDay===44)&&x.days.some(day=>day.leadDay===45));
 assert.equal(nativeWindow.confidence,"較完整");
});
test("does not rank months when historical and seasonal evidence are absent",()=>{
 const region=makeRegion();region.outlook.periods=[];
 const result=rankFiveDayGolfWindows(region);
 assert.equal(result.status,"insufficient_evidence");
 assert.equal(result.totalRecommendations,0);
 assert.ok(result.monthlyRecommendations.every(x=>x.recommendations.length===0));
});
test("limits the last valid five-day trip to D86-D90",()=>{
 const result=rankFiveDayGolfWindows(makeRegion(),{minLeadDay:86,maxLeadDay:90});
 const rows=allRecommendations(result);
 assert.equal(result.candidatesEvaluated,1);
 assert.equal(rows[0].departureLeadDay,86);assert.equal(rows[0].returnLeadDay,90);
});

test("keeps ERA5 rain frequency in percent and does not treat neutral seasonal tendency as directional evidence",()=>{
 const region=makeRegion();
 region.outlook.periods=region.outlook.periods.map(period=>({...period,tendency:"接近季節基準／訊號不明顯"}));
 region.historicalDays=[];
 for(let offset=16;offset<90;offset++){
  const d=new Date(region.today+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+offset);
  region.historicalDays.push({date:d.toISOString().slice(0,10),rainFrequency:42,rainMean:2.5});
 }
 const result=rankFiveDayGolfWindows(region,{minLeadDay:17,maxLeadDay:21});
 const first=result.monthlyRecommendations[0].recommendations[0];
 assert.equal(first.days[0].historicalWetFrequencyPct,42);
 assert.ok(first.days.every(day=>day.historicalWetFrequencyPct===42));
 assert.ok(first.days.every(day=>day.modelEvidence===false));
 assert.equal(first.confidence,"有限");
 assert.equal(result.monthlyRecommendations[0].status,"limited_evidence");
 assert.ok(first.planningScore>40&&first.planningScore<80);
});

test("counts a shared weekly tendency as one period-level signal, not three independent daily forecasts",()=>{
 const region=makeRegion();
 region.historicalDays=[];
 for(let offset=16;offset<90;offset++){
  const d=new Date(region.today+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+offset);
  region.historicalDays.push({date:d.toISOString().slice(0,10),rainFrequency:42,rainMean:2.5});
 }
 const result=rankFiveDayGolfWindows(region,{minLeadDay:20,maxLeadDay:24});
 const rec=result.monthlyRecommendations.flatMap(x=>x.recommendations)[0];
 assert.equal(rec.modelEvidenceDays,3);
 assert.equal(rec.confidence,"中等");
});

test("applies a daytime cold penalty to golf-window ranking, but not for overnight low alone",()=>{
 const makeWithHigh=(high,low=-2)=>{
  const region=makeRegion();region.historicalDays=[];
  for(let offset=16;offset<90;offset++){
   const d=new Date(region.today+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+offset);
   region.historicalDays.push({date:d.toISOString().slice(0,10),rainFrequency:20,rainMean:1.2,highMean:high,lowMean:low});
  }
  return region;
 };
 const cold=rankFiveDayGolfWindows(makeWithHigh(3),{minLeadDay:20,maxLeadDay:24}).monthlyRecommendations[0].recommendations[0];
 const mild=rankFiveDayGolfWindows(makeWithHigh(12,-5),{minLeadDay:20,maxLeadDay:24}).monthlyRecommendations[0].recommendations[0];
 assert.ok(cold.days.every(day=>day.daytimeColdPenalty===20));
 assert.ok(mild.days.every(day=>day.daytimeColdPenalty===0));
 assert.ok(cold.planningScore<mild.planningScore);
 assert.ok(mild.days.every(day=>day.historicalMeanLowC===-5));
});

test("allows controlled cold-penalty sensitivity variants",()=>{
 const region=makeRegion();region.historicalDays=[];
 for(let offset=16;offset<90;offset++){
  const d=new Date(region.today+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+offset);
  region.historicalDays.push({date:d.toISOString().slice(0,10),rainFrequency:20,rainMean:1.2,highMean:3,lowMean:-4});
 }
 const current=rankFiveDayGolfWindows(region,{minLeadDay:20,maxLeadDay:24});
 const noPenalty=rankFiveDayGolfWindows(region,{minLeadDay:20,maxLeadDay:24,coldPenaltyModerate:0,coldPenaltySevere:0});
 assert.equal(current.monthlyRecommendations[0].recommendations[0].planningScore,
              noPenalty.monthlyRecommendations[0].recommendations[0].planningScore-20);
});

test("vetoes a five-day window when any of the three golf days reaches freezing",()=>{
 const region=makeRegion();const date="2026-12-15";
 region.safetySignals.find(x=>x.date===date).fields.temperature_2m_min=0;
 const result=rankFiveDayGolfWindows(region,{minLeadDay:17,maxLeadDay:21});
 assert.equal(result.excludedForSafetyVeto,1);
 assert.equal(result.totalRecommendations,0);
});
test("vetoes a five-day window for any Japan or Korea snowfall signal regardless of amount",()=>{
 const region=makeRegion();const date="2026-12-15";
 const row=region.safetySignals.find(x=>x.date===date);row.snow.snowRisk=true;
 const result=rankFiveDayGolfWindows(region,{minLeadDay:17,maxLeadDay:21});
 assert.equal(result.excludedForSafetyVeto,1);
 assert.equal(result.totalRecommendations,0);
});
test("skips a five-day window when a golf day lacks safety evidence",()=>{
 const region=makeRegion();const date="2026-12-15";
 region.safetySignals.find(x=>x.date===date).safetyEvidence.dailySafetyAvailable=false;
 const result=rankFiveDayGolfWindows(region,{minLeadDay:17,maxLeadDay:21});
 assert.equal(result.skippedForMissingSafetyEvidence,1);
 assert.equal(result.totalRecommendations,0);
});
test("does not apply snowfall veto to countries other than Japan and Korea",()=>{
 const region=makeRegion();region.countryCode="TH";
 const date="2026-12-15";const row=region.safetySignals.find(x=>x.date===date);row.snow.snowRisk=true;
 const result=rankFiveDayGolfWindows(region,{minLeadDay:17,maxLeadDay:21});
 assert.equal(result.excludedForSafetyVeto,0);
 assert.equal(result.totalRecommendations,1);
});
