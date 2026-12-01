import { mkdir, readFile, writeFile } from "node:fs/promises";

const registry = JSON.parse(await readFile(new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"));
const selectedIdsCsv = "MY-BORNEO-01,MY-SOUTH-01,MY-CENTRAL-01,MY-EAST-01,MY-HIGHLAND-01,ID-CJAVA-01,ID-EJAVA-01,ID-WJAVA-01,ID-JKT-01,ID-BALI-01";
const selectedIds = new Set(selectedIdsCsv.split(","));
const regions = registry.countries.flatMap(country => country.subregions
  .filter(region => selectedIds.has(region.id))
  .map(region => ({ ...region, countryCode: country.countryCode })));
const expectedIds = [...selectedIds];
const baseline = {
  "MY-BORNEO-01": {"2027-01":-211.5,"2027-02":-201.4},
  "MY-SOUTH-01": {"2027-01":0.8},
  "ID-CJAVA-01": {"2027-01":-13.5,"2027-02":31.6},
  "ID-EJAVA-01": {"2027-01":68.5}
};
const targets = ["MY-BORNEO-01","MY-SOUTH-01","ID-CJAVA-01","ID-EJAVA-01"];
const neighbors = {
  "MY-SOUTH-01":["MY-CENTRAL-01","MY-EAST-01","MY-HIGHLAND-01"],
  "ID-CJAVA-01":["ID-EJAVA-01","ID-WJAVA-01","ID-JKT-01"],
  "ID-EJAVA-01":["ID-CJAVA-01","ID-BALI-01"]
};
const runAt = new Date().toISOString();
function localDate(timezone) {
  const parts = new Intl.DateTimeFormat("en-CA",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(runAt));
  const v = Object.fromEntries(parts.map(p=>[p.type,p.value]));
  return v.year+"-"+v.month+"-"+v.day;
}
function addDays(date, days) { return new Date(Date.parse(date+"T00:00:00Z")+days*86400000).toISOString().slice(0,10); }
function median(values) { const a=values.filter(Number.isFinite).sort((x,y)=>x-y); if(!a.length)return null; const m=Math.floor(a.length/2); return a.length%2?a[m]:(a[m-1]+a[m])/2; }
const byId = new Map(regions.map(r=>[r.id,r]));
if (regions.length !== expectedIds.length) throw new Error("Missing region registry entries: "+expectedIds.filter(id=>!byId.has(id)).join(","));
async function fetchOne(region) {
  const point=region.candidateCoordinates;
  const params=new URLSearchParams({
    latitude:String(point.latitude),longitude:String(point.longitude),timezone:point.timezone,
    monthly:"temperature_2m_anomaly,precipitation_anomaly,precipitation_mean",
    temperature_unit:"celsius",precipitation_unit:"mm",models:"ecmwf_seas5"
  });
  const url="https://seasonal-api.open-meteo.com/v1/seasonal?"+params;
  let response;
  for(let attempt=0;attempt<3;attempt++){
    response=await fetch(url);
    if(response.ok)break;
    if(!(response.status===429||response.status>=500)||attempt===2)throw new Error(region.id+" HTTP "+response.status);
    await new Promise(resolve=>setTimeout(resolve,1500*(attempt+1)));
  }
  const payload=await response.json();
  const months=Array.isArray(payload.monthly?.time)?payload.monthly.time:[];
  const records=months.map((time,i)=>({
    month:String(time).slice(0,7),
    temperatureAnomaly:{value:payload.monthly?.temperature_2m_anomaly?.[i]??null,unit:payload.monthly_units?.temperature_2m_anomaly??null},
    precipitationAnomaly:{value:payload.monthly?.precipitation_anomaly?.[i]??null,unit:payload.monthly_units?.precipitation_anomaly??null},
    precipitationMean:{value:payload.monthly?.precipitation_mean?.[i]??null,unit:payload.monthly_units?.precipitation_mean??null}
  }));
  return {
    id:region.id,countryCode:region.countryCode,label:region.label??region.subregion??region.id,
    coordinates:{latitude:point.latitude,longitude:point.longitude,timezone:point.timezone},
    requestedModel:"ecmwf_seas5",responseModel:payload.model??null,
    fetchedAt:new Date().toISOString(),generationTimeMs:Number.isFinite(payload.generationtime_ms)?payload.generationtime_ms:null,
    timezoneReturned:payload.timezone??null,monthlyUnits:payload.monthly_units??null,
    rawMonthly:payload.monthly??null,records
  };
}
const fetched=[];
const failures=[];
for(const region of regions){
  try { fetched.push(await fetchOne(region)); }
  catch(error){ failures.push({id:region.id,error:error instanceof Error?error.message:String(error)}); }
}
const resultMap=new Map(fetched.map(r=>[r.id,r]));
const referenceMonths=[...new Set(regions.flatMap(r=>{
  const date=localDate(r.candidateCoordinates.timezone);
  return [addDays(date,45).slice(0,7),addDays(date,89).slice(0,7)];
}))].sort();
const reviews=[];
for(const id of targets){
  const record=resultMap.get(id);
  if(!record){reviews.push({id,status:"fetch-failed"});continue;}
  for(const month of referenceMonths){
    const row=record.records.find(r=>r.month===month);
    const old=baseline[id]?.[month];
    if(old===undefined && !row)continue;
    if(old===undefined)continue;
    const raw=row?.precipitationAnomaly?.value;
    const unit=row?.precipitationAnomaly?.unit??null;
    const peers=(neighbors[id]??[]).map(peerId=>{
      const peer=resultMap.get(peerId),peerRow=peer?.records.find(r=>r.month===month);
      return {id:peerId,value:peerRow?.precipitationAnomaly?.value??null,unit:peerRow?.precipitationAnomaly?.unit??null};
    });
    const peerMedian=median(peers.map(p=>p.value));
    reviews.push({
      id,month,status:row?"available":"missing-month",
      baselineB2137:{precipitationAnomalyMm:old},
      currentRaw:row??null,
      differenceFromBaseline:typeof raw==="number"?Number((raw-old).toFixed(3)):null,
      sameCountryNeighborComparison:peers.length?{neighbors:peers,median:peerMedian,deltaFromMedian:typeof raw==="number"&&peerMedian!==null?Number((raw-peerMedian).toFixed(3)):null}:null,
      assessment:!row?"需查明月份缺漏":unit!=="mm"?"單位不符，暫不判讀":typeof raw!=="number"?"數值缺漏":Math.abs(raw-old)>0.01?"與 B2.13.7 基準不同，需確認預報更新":"與 B2.13.7 數值一致；仍需視為季節距平而非逐日雨量"
    });
  }
}
const report={
  auditId:"B2.13.8-FOCUSED-ANOMALY-REVIEW",runAt,status:failures.length?"partial":"complete",
  provider:"Open-Meteo Seasonal Forecast API",requestedModel:"ecmwf_seas5",
  scope:{flaggedRegions:targets,regionsRequested:regions.length,regionsFetched:fetched.length,neighborContextOnly:Object.keys(neighbors),months:referenceMonths},
  rules:["保存上游回傳 monthly 欄位及 units，不做修正或插補","requestedModel 與 responseModel 分開記錄；responseModel 缺值不得視為已驗證模型版本","precipitation_anomaly 是月距平，不是當月實際雨量或逐日降雨預報","鄰區比較僅為人工複核線索，不代表區域差異就是錯誤"],
  failures,reviews,regions:fetched,
  activation:{productionEnabled:false,rankingEnabled:false,uiConnected:false,deployed:false}
};
await mkdir(new URL("../artifacts/b2-13/",import.meta.url),{recursive:true});
await writeFile(new URL("../artifacts/b2-13/focused-anomaly-review.json",import.meta.url),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({auditId:report.auditId,status:report.status,regionsFetched:report.scope.regionsFetched,regionsRequested:report.scope.regionsRequested,months:referenceMonths,failures,reviewRows:reviews.length,output:"artifacts/b2-13/focused-anomaly-review.json"},null,2));
if(failures.length)process.exitCode=1;
