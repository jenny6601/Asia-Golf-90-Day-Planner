import fs from "node:fs/promises";
import {getAppMonthlyTop3Selection,getAppMonthlyTop3Months} from "../assets/js/monthly-top3-app-integration.js";
import {resetMonthlyTop3DatasetCache} from "../assets/js/monthly-top3-data-loader.js";

const dataPath=process.argv[2]||"artifacts/asia-80-region-monthly-top3-display-policy.json";
const registryPath=process.argv[3]||"config/global/weather-subregions.json";
const dataset=JSON.parse(await fs.readFile(dataPath,"utf8"));
const registry=JSON.parse(await fs.readFile(registryPath,"utf8"));
const subregions=registry.countries.flatMap(country=>(country.subregions||[]).map(row=>({...row,countryCode:country.countryCode,countryNameZh:country.countryNameZh})));
if(dataset.totalRegions!==80||dataset.regions.length!==80)throw new Error("Runtime dataset does not contain 80 regions");
const sourceRecommendationCount=dataset.regions.reduce((n,r)=>n+(r.monthlyRecommendations||[]).reduce((m,b)=>m+(b.recommendations||[]).length,0),0);
if(dataset.monthlyRegionBuckets!==80*dataset.months.length||dataset.totalRecommendations!==sourceRecommendationCount)throw new Error("Monthly bucket or source recommendation count mismatch");
let fetchCalls=0;
const fetchImpl=async()=>{fetchCalls++;return {ok:true,json:async()=>dataset}};
resetMonthlyTop3DatasetCache();
let buckets=0,recommendations=0,empty=0,one=0,two=0,three=0;
const monthsByRegion={};
for(const region of dataset.regions){
 const sub=subregions.find(x=>x.countryCode===region.countryCode&&x.id===region.subregionId);
 if(!sub)throw new Error("Missing app directory subregion: "+region.countryCode+"|"+region.subregionId);
 const months=await getAppMonthlyTop3Months({countryCode:region.countryCode,subregionId:region.subregionId,fetchImpl});
 if(JSON.stringify(months)!==JSON.stringify(dataset.months))throw new Error("App month list mismatch: "+region.subregionId);
 monthsByRegion[region.subregionId]=months;
 for(const month of months){
  const model=await getAppMonthlyTop3Selection({countryCode:region.countryCode,subregionId:region.subregionId,month,subregion:sub,fetchImpl});
  if(!model)throw new Error("App integration returned null for published region/month: "+region.subregionId+" "+month);
  const count=model.recommendations.length;
  if(count>3)throw new Error("More than three recommendations: "+region.subregionId+" "+month);
  if(count===0)empty++;else if(count===1)one++;else if(count===2)two++;else three++;
  const ranks=model.recommendations.map(x=>x.rank);
  if(ranks.some((rank,index)=>rank!==index+1))throw new Error("Recommendation ranks are not sequential: "+region.subregionId+" "+month);
  if(!model.displayStatus||!model.guidanceZh||!model.rankingMeaning)throw new Error("Missing month display metadata: "+region.subregionId+" "+month);
  for(const item of model.recommendations){
   if(!item.displayStatus||!item.displayLabelZh||!Array.isArray(item.displayReasons))throw new Error("Missing item display metadata");
   if(!Array.isArray(item.golfDates)||item.golfDates.length!==3)throw new Error("Malformed three-golf-day itinerary");
  }
  buckets++;recommendations+=count;
 }
}
if(buckets!==80*dataset.months.length||recommendations!==dataset.totalRecommendations)throw new Error("App facade count mismatch: "+buckets+" buckets / "+recommendations+" recommendations; source="+dataset.totalRecommendations);
if(fetchCalls!==1)throw new Error("Dataset loader cache did not reuse one fetch: "+fetchCalls);
console.log(JSON.stringify({valid:true,regions:80,months:dataset.months,monthlyBuckets:buckets,recommendations,emptyBuckets:empty,oneRecommendationBuckets:one,twoRecommendationBuckets:two,threeRecommendationBuckets:three,fetchCalls,uiChanged:false,productionDeployment:false},null,2));
