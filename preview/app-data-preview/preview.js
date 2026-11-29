import {getAppMonthlyTop3Selection} from "../../assets/js/monthly-top3-app-integration.js";
const $=id=>document.getElementById(id);
const status=$("status"),result=$("result"),country=$("country"),region=$("region"),month=$("month");
let registry,selectedSubregion;
const countryNames={JP:"日本",KR:"韓國",CN:"中國",VN:"越南",TH:"泰國",MY:"馬來西亞",SG:"新加坡",ID:"印尼"};
function option(select,value,label){const o=document.createElement("option");o.value=value;o.textContent=label;select.append(o)}
async function start(){
 try{
  registry=await fetch("../../config/global/weather-subregions.json").then(r=>{if(!r.ok)throw Error("分區目錄讀取失敗");return r.json()});
  const data=await fetch("../../public/data/asia-80-region-monthly-top3-display-policy.json").then(r=>{if(!r.ok)throw Error("推薦資料讀取失敗");return r.json()});
  if(data.totalRegions!==80||data.totalRecommendations<0||data.totalRecommendations>720||data.monthlyRegionBuckets!==240)throw Error("推薦資料數量不符");
  window.__previewDataset=data;
  for(const c of registry.countries)option(country,c.countryCode,countryNames[c.countryCode]||c.countryNameZh||c.countryCode);
  const availableMonths=[...new Set(data.regions.flatMap(r=>(r.monthlyRecommendations||[]).map(m=>m.month)))].sort();
  for(const m of availableMonths)option(month,m,m);
  country.addEventListener("change",populateRegions);
  region.addEventListener("change",render);
  month.addEventListener("change",render);
  populateRegions();
  status.textContent=`資料載入成功：${data.totalRegions} 區、${data.monthlyRegionBuckets} 組月份、${data.totalRecommendations} 筆實際推薦。`;
 }catch(e){status.textContent="載入失敗："+e.message;status.classList.add("warn")}
}
function populateRegions(){
 region.replaceChildren();
 const c=registry.countries.find(x=>x.countryCode===country.value);
 for(const s of (c?.subregions||[]))option(region,s.id,s.label||s.subregion||s.id);
 render();
}
async function render(){
 selectedSubregion=registry.countries.find(x=>x.countryCode===country.value)?.subregions.find(x=>x.id===region.value);
 if(!selectedSubregion||!month.value)return;
 result.replaceChildren();
 const wait=document.createElement("p");wait.textContent="正在讀取所選分區月份…";result.append(wait);
 try{
  const model=await getAppMonthlyTop3Selection({countryCode:country.value,subregionId:region.value,month:month.value,subregion:selectedSubregion,url:"../../public/data/asia-80-region-monthly-top3-display-policy.json"});
  result.replaceChildren();
  if(!model){result.textContent="此分區目前沒有該月份推薦資料。";return}
  const heading=document.createElement("h2");heading.textContent=model.regionLabel+"｜"+model.month;result.append(heading);
  const summary=document.createElement("p");summary.textContent=model.qualityLabelZh+"。"+model.guidanceZh;result.append(summary);
  for(const item of model.recommendations){
   const card=document.createElement("article");card.className="item";
   const title=document.createElement("div");title.className="rank";title.textContent="Top "+item.rank+"｜"+item.startDate+" ～ "+item.endDate;card.append(title);
   const golf=document.createElement("p");golf.textContent="打球日期："+(item.golfDates||[]).join("、");card.append(golf);
   const score=document.createElement("span");score.className="tag";score.textContent="規劃分數："+(item.planningScore??"未提供");card.append(score);
   const label=document.createElement("span");label.className="tag";label.textContent=item.displayLabelZh;card.append(label);
   if(item.displayReasons?.length){const warning=document.createElement("p");warning.className="warn";warning.textContent="注意："+item.displayReasons.join("、");card.append(warning)}
   result.append(card);
  }
 }catch(e){result.replaceChildren();const err=document.createElement("p");err.className="warn";err.textContent="讀取失敗："+e.message;result.append(err)}
}
start();
