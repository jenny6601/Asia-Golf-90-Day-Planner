import test from "node:test";
import assert from "node:assert/strict";
import { validateMonthlyTop3AppContract, getMonthlyTop3, resolveMonthlyTop3Label } from "../assets/js/monthly-top3-recommendations.js";

const codes = { JP:37, KR:6, CN:7, VN:6, TH:7, MY:8, SG:1, ID:8 };
const add = (date,n) => { const d=new Date(date+"T12:00:00Z"); d.setUTCDate(d.getUTCDate()+n); return d.toISOString().slice(0,10); };
function fixture() {
  const subregions = Object.entries(codes).flatMap(([countryCode,count]) =>
    Array.from({length:count},(_,i)=>({countryCode,id:countryCode+"-"+i,label:countryCode+" region "+i,countryNameZh:countryCode}))
  );
  const regions = subregions.map(s=>({
    countryCode:s.countryCode,subregionId:s.id,
    monthlyRecommendations:[{
      month:"2027-01",qualityLabelZh:"品質尚可",climateReviewLabelZh:"氣候參考",displayPolicy:{status:"comparison_only",guidanceZh:"審慎比較"},
      recommendations:[{
        rank:1,startDate:"2027-01-01",endDate:"2027-01-05",
        golfDates:[add("2027-01-01",1),add("2027-01-01",2),add("2027-01-01",3)],
        qualityScoreBand:"middle",qualityScoreLabelZh:"中間分數",confidence:"中等",planningScore:65,displayPolicy:{status:"comparison_candidate",labelZh:"可供比較"}
      }]
    }]
  }));
  return {subregions,dataset:{totalRegions:80,monthlyRegionBuckets:80,totalRecommendations:80,regions}};
}
test("validates all 80 App subregions and five-day Top 3 rows",()=>{
 const {subregions,dataset}=fixture();
 assert.deepEqual(validateMonthlyTop3AppContract(dataset,subregions).recommendations,80);
});
test("rejects mismatched subregion IDs instead of silently substituting",()=>{
 const {subregions,dataset}=fixture(); dataset.regions[0].subregionId="UNKNOWN";
 assert.throws(()=>validateMonthlyTop3AppContract(dataset,subregions),/absent from App registry/);
});
test("rejects non-five-day windows and incorrect golf-day positions",()=>{
 const {subregions,dataset}=fixture(); dataset.regions[0].monthlyRecommendations[0].recommendations[0].endDate="2027-01-06";
 assert.throws(()=>validateMonthlyTop3AppContract(dataset,subregions),/five-day departure window/);
});
test("lookup requires exact country, subregion and month",()=>{
 const {subregions,dataset}=fixture(),s=subregions[0];
 assert.equal(getMonthlyTop3(dataset,{countryCode:s.countryCode,subregionId:s.id,month:"2027-01"}).recommendations.length,1);
 assert.equal(getMonthlyTop3(dataset,{countryCode:s.countryCode,subregionId:"wrong",month:"2027-01"}),null);
 assert.equal(getMonthlyTop3(dataset,{countryCode:s.countryCode,subregionId:s.id,month:"2027-02"}),null);
});
test("directory label is added without changing recommendation data",()=>{
 const {subregions,dataset}=fixture(),s=subregions[0],row=getMonthlyTop3(dataset,{countryCode:s.countryCode,subregionId:s.id,month:"2027-01"});
 assert.equal(resolveMonthlyTop3Label(row,s).regionLabel,s.label);
});
