import test from "node:test";
import assert from "node:assert/strict";
import {buildAppDisplayDataset} from "../scripts/build_asia_80_region_app_display_dataset.mjs";
const counts={JP:37,KR:6,CN:7,VN:6,TH:7,MY:8,SG:1,ID:8};
function fixture(){
 const countries=[],regions=[];let i=0;
 for(const [code,n] of Object.entries(counts)){const subregions=[];for(let j=0;j<n;j++){const id=code+"-"+j;subregions.push({id,label:id});const months=code==="JP"&&j===0?[{month:"2026-12",status:"ranked",candidatesEvaluated:4,eligibleWindows:1,recommendations:[{startDate:"2026-12-01",endDate:"2026-12-05",golfDates:["2026-12-02","2026-12-03","2026-12-04"],travelDays:5,nights:4,golfDays:3,confidence:"中等",days:[2,3,4].map(d=>({date:"2026-12-0"+d,safetyEvidenceAvailable:true,safetyVeto:false,minimumTemperatureC:3,snowRisk:false}))}]}]:[];
 regions.push({countryCode:code,subregionId:id,status:months.length?"ranked":"insufficient_evidence",excludedForSafetyVeto:0,skippedForMissingSafetyEvidence:0,monthlyRecommendations:months});i++}countries.push({countryCode:code,subregions})}
 return {raw:{totalRegions:80,engine:"test",summary:{totalMonthlyRecommendations:1},regions:regions.map(r=>({...r,monthlyRecommendations:r.monthlyRecommendations})) .map(r=>({...r,monthlyRecommendations:[...r.monthlyRecommendations,...(r.monthlyRecommendations.length? [{month:"2027-01",status:"ranked",candidatesEvaluated:0,eligibleWindows:0,recommendations:[]},{month:"2027-02",status:"ranked",candidatesEvaluated:0,eligibleWindows:0,recommendations:[]}]:[])]}))},registry:{countries}};
}
test("creates 240 explicit region-month rows without inventing recommendations",()=>{
 const {raw,registry}=fixture(),out=buildAppDisplayDataset(raw,registry);
 assert.equal(out.totalRegions,80);assert.equal(out.monthlyRegionBuckets,240);assert.equal(out.totalRecommendations,1);
 assert.equal(out.regions[0].monthlyRecommendations.length,3);
 assert.equal(out.regions[0].monthlyRecommendations[0].recommendations.length,1);
 assert.equal(out.regions[0].monthlyRecommendations[1].recommendations.length,0);
});
test("rejects unsafe golf-day evidence",()=>{
 const {raw,registry}=fixture();raw.regions[0].monthlyRecommendations[0].recommendations[0].days[0].minimumTemperatureC=0;
 assert.throws(()=>buildAppDisplayDataset(raw,registry),/安全證據/);
});


test("supports a rolling 90-day horizon that crosses four calendar months",()=>{
 const {raw,registry}=fixture();
 for(const region of raw.regions)region.monthlyRecommendations.push({month:"2027-03",status:"insufficient_evidence",candidatesEvaluated:0,eligibleWindows:0,recommendations:[]});
 const out=buildAppDisplayDataset(raw,registry);
 assert.deepEqual(out.months,["2026-12","2027-01","2027-02","2027-03"]);
 assert.equal(out.monthlyRegionBuckets,320);
 assert.equal(out.totalRecommendations,1);
});


test("distinguishes regions with no safe windows from regions with insufficient safety evidence",()=>{
 const {raw,registry}=fixture();
 const first=raw.regions[0];
 first.status="insufficient_evidence";
 first.excludedForSafetyVeto=70;
 first.skippedForMissingSafetyEvidence=3;
 first.monthlyRecommendations=[];
 raw.regions[1].monthlyRecommendations=["2026-12","2027-01","2027-02"].map(month=>({month,status:"ranked",candidatesEvaluated:0,eligibleWindows:0,recommendations:[]}));
 raw.summary.totalMonthlyRecommendations=0;
 const out=buildAppDisplayDataset(raw,registry);
 const region=out.regions.find(x=>x.subregionId===first.subregionId);
 assert.equal(region.regionStatus,"no_safe_window");
 assert.ok(region.monthlyRecommendations.every(x=>x.status==="no_safe_window"));
 assert.ok(region.monthlyRecommendations.every(x=>x.qualityLabelZh==="沒有符合安全條件的時段"));
});
