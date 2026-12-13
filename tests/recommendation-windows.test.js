import test from "node:test";
import assert from "node:assert/strict";
import {buildFiveDayWindows,pickRecommendedFiveDayWindows} from "../assets/js/recommendation-windows.js";

const makeAssessment = (eligibleDates, days = 31) => Array.from({length:days},(_,i)=>{
 const date="2026-12-"+String(i+1).padStart(2,"0");
 const status=eligibleDates.includes(date)?"適打":"不適";
 return {date,valid:true,grade:status==="適打"?0:3,chance:status==="適打"?10:80,amount:status==="適打"?.2:5,status};
});
const dates=Array.from({length:31},(_,i)=>"2026-12-"+String(i+1).padStart(2,"0"));

test("Top 1-3 prioritize five-day windows with three consecutive eligible core play days",()=>{
 const eligible=["2026-12-02","2026-12-03","2026-12-04","2026-12-09","2026-12-10","2026-12-11","2026-12-16","2026-12-17","2026-12-18"];
 const windows=buildFiveDayWindows(makeAssessment(eligible),dates);
 const top=pickRecommendedFiveDayWindows(windows,3);
 assert.equal(top.length,3);
 assert.ok(top.every(x=>x.qualifies));
 assert.deepEqual(top.map(x=>x.coreStart),["2026-12-02","2026-12-09","2026-12-16"]);
 assert.ok(top.every(x=>x.recommendationType==="符合核心條件"));
});

test("fills remaining Top 3 slots with clearly labeled near-match weather candidates",()=>{
 const eligible=["2026-12-02","2026-12-03","2026-12-04","2026-12-09","2026-12-10"];
 const windows=buildFiveDayWindows(makeAssessment(eligible),dates);
 const top=pickRecommendedFiveDayWindows(windows,3);
 assert.equal(top.length,3);
 assert.equal(top[0].qualifies,true);
 assert.ok(top.slice(1).every(x=>!x.qualifies));
 assert.ok(top.slice(1).every(x=>x.recommendationType==="接近條件（替代推薦）"));
 assert.ok(top.slice(1).every(x=>x.explanation.includes("請查看每日原因後自行判斷")));
});

test("returns near-match candidates when no window fully qualifies",()=>{
 const eligible=["2026-12-02","2026-12-03","2026-12-09","2026-12-10","2026-12-17"];
 const windows=buildFiveDayWindows(makeAssessment(eligible),dates);
 const top=pickRecommendedFiveDayWindows(windows,3);
 assert.ok(top.length>0);
 assert.ok(top.every(x=>x.recommendationType==="接近條件（替代推薦）"));
});

test("incomplete daily data is excluded instead of being interpolated",()=>{
 const assessment=makeAssessment(["2026-12-02","2026-12-03","2026-12-04"]).filter(x=>x.date!=="2026-12-03");
 const windows=buildFiveDayWindows(assessment,dates);
 assert.equal(windows.some(x=>x.start<="2026-12-03"&&x.end>="2026-12-03"),false);
});
test("the three core days may mix suitable and playable statuses",()=>{
 const assessment=makeAssessment(["2026-12-02","2026-12-04"]);
 assessment.find(x=>x.date==="2026-12-03").status="可打";
 const windows=buildFiveDayWindows(assessment,dates);
 const match=windows.find(x=>x.start==="2026-12-01");
 assert.equal(match.coreEligible,3);
 assert.equal(match.qualifies,true);
 assert.deepEqual(match.coreDays.map(x=>x.status),["適打","可打","適打"]);
});

test("snowfall and freezing are hard exclusions for both qualified and near-match candidates",()=>{
 const assessment=makeAssessment([
  "2026-12-02","2026-12-03","2026-12-04",
  "2026-12-09","2026-12-10","2026-12-11"
 ]);
 // Put hard-stop flags on otherwise-qualified core days to verify the final
 // recommendation gate independently of the upstream daily classification.
 assessment.find(x=>x.date==="2026-12-03").snowRisk=true;
 assessment.find(x=>x.date==="2026-12-10").freezingRisk=true;
 const top=pickRecommendedFiveDayWindows(buildFiveDayWindows(assessment,dates),3);
 assert.ok(top.every(x=>!x.coreDays.some(day=>day.snowRisk===true||day.freezingRisk===true)));
 assert.ok(top.every(x=>!["2026-12-03","2026-12-10"].some(date=>x.coreDays.some(day=>day.date===date))));
});

test("a complete 90-day planning horizon produces exactly 86 rolling five-day trips",()=>{
 const start=new Date("2026-11-29T12:00:00Z");
 const dates=Array.from({length:90},(_,i)=>{
  const d=new Date(start);d.setUTCDate(d.getUTCDate()+i);return d.toISOString().slice(0,10);
 });
 const assessment=dates.map(date=>({date,valid:true,grade:1,chance:25,amount:0.8,status:"適打"}));
 const windows=buildFiveDayWindows(assessment,dates);
 assert.equal(windows.length,86);
 assert.equal(windows[0].start,dates[0]);
 assert.equal(windows.at(-1).end,dates.at(-1));
 assert.ok(windows.every(x=>x.days.length===5&&x.coreDays.length===3));
 assert.ok(windows.every(x=>x.coreDays[0].date===x.days[1].date&&x.coreDays[2].date===x.days[3].date));
 const top=pickRecommendedFiveDayWindows(windows,3);
 assert.equal(top.length,3);
 assert.ok(top.every(x=>x.qualifies));
 assert.ok(top.every((x,i)=>i===0||(Date.parse(x.start+"T12:00:00Z")-Date.parse(top[i-1].start+"T12:00:00Z"))/86400000>=5));
});
