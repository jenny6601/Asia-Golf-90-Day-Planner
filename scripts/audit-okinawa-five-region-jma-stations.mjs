import fs from "node:fs/promises";
import { parseAmedasPointBlock } from "./jma-amedas-validation.js";

const BASE = "https://www.jma.go.jp/bosai/amedas";
const STATIONS = [
  { id:"91107", name:"Nago", type:"B", latitude:26.5933333, longitude:127.965, elevationM:6, elements:["precipitation","temperature","wind","sunshine","humidity","pressure"] },
  { id:"91121", name:"Yomitan", type:"C", latitude:26.4066667, longitude:127.7333333, elevationM:90, elements:["precipitation"] },
  { id:"91166", name:"Miyagijima", type:"C", latitude:26.3633333, longitude:127.9716667, elevationM:100, elements:["precipitation","temperature","wind","sunshine"] },
  { id:"91241", name:"Itokazu", type:"C", latitude:26.1533333, longitude:127.765, elevationM:186, elements:["precipitation","temperature","wind","sunshine"] },
  { id:"93041", name:"Miyakojima", type:"A", latitude:24+47.6/60, longitude:125+16.7/60, elevationM:39, elements:["precipitation","temperature","wind"] },
  { id:"93051", name:"Gusukube", type:null, latitude:24+44.6/60, longitude:125+24.6/60, elevationM:55, elements:["precipitation"] },
  { id:"94101", name:"Ohara", type:"C", latitude:24+15.9/60, longitude:123+52.3/60, elevationM:33, elements:["precipitation","temperature","wind","sunshine","humidity"] }
];
const REGIONS = [
  { id:"JP-OKI-MAIN-NORTH", label:"沖繩本島北部", latitude:26.524228, longitude:127.939192, precipitation:["91107"], temperature:["91107"] },
  { id:"JP-OKI-MAIN-CENTRAL", label:"沖繩本島中部", latitude:26.455335, longitude:127.820344, precipitation:["91121"], temperature:["91166"] },
  { id:"JP-OKI-MAIN-SOUTH", label:"沖繩本島南部", latitude:26.113785, longitude:127.739021, precipitation:["91241"], temperature:["91241"] },
  { id:"JP-OKI-OUTER-ISLANDS", label:"宮古島球場群", latitude:24.734437, longitude:125.437101, precipitation:["93051"], temperature:["93041"] },
  { id:"JP-OKI-YAEYAMA", label:"八重山／小濱島球場群", latitude:24.346608, longitude:123.980576, precipitation:["94101"], temperature:["94101"] }
];
const rad = x => x * Math.PI / 180;
function distanceKm(a,b) {
  const dLat=rad(b.latitude-a.latitude), dLon=rad(b.longitude-a.longitude);
  const p1=rad(a.latitude), p2=rad(b.latitude);
  const h=Math.sin(dLat/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dLon/2)**2;
  return 6371*2*Math.atan2(Math.sqrt(h),Math.sqrt(1-h));
}
function addDays(date,n) {
  return new Date(Date.parse(date+"T12:00:00Z")+n*86400000).toISOString().slice(0,10);
}
async function get(url, asText=false) {
  const r=await fetch(url,{headers:{"User-Agent":"AsiaGolfClimate-Okinawa-Station-Audit/1.0"},signal:AbortSignal.timeout(25000)});
  if(!r.ok) throw new Error("HTTP "+r.status+" "+url);
  return asText?(await r.text()).trim():r.json();
}
async function mapLimit(items,limit,fn) {
  const out=new Array(items.length); let next=0;
  await Promise.all(Array.from({length:limit},async()=>{
    while(true){const i=next++;if(i>=items.length)return;out[i]=await fn(items[i]);}
  }));
  return out;
}
const [table, latestTime] = await Promise.all([
  get(BASE+"/const/amedastable.json"),
  get(BASE+"/data/latest_time.txt",true)
]);
const latestDate=latestTime.slice(0,10), endDate=addDays(latestDate,-1), startDate=addDays(endDate,-6);
const dates=Array.from({length:7},(_,i)=>addDays(startDate,i));
const metadata=STATIONS.map(s=>{
  const x=table[s.id];
  if(!x) return {...s,metadataFound:false,metadataMatch:false};
  const lat=x.lat[0]+x.lat[1]/60, lon=x.lon[0]+x.lon[1]/60;
  return {...s,metadataFound:true,official:{type:x.type,elements:x.elems,latitude:lat,longitude:lon,elevationM:x.alt},
    coordinateDeltaM:Math.round(distanceKm(s,{latitude:lat,longitude:lon})*1000),
    metadataMatch:(!s.type||x.type===s.type)&&Math.abs(lat-s.latitude)<0.001&&Math.abs(lon-s.longitude)<0.001&&Number(x.alt)===s.elevationM};
});
const jobs=STATIONS.flatMap(station=>dates.flatMap(date=>Array.from({length:8},(_,i)=>({station,date,hour:i*3}))));
const blocks=await mapLimit(jobs,8,async job=>{
  const hh=String(job.hour).padStart(2,"0"), ymd=job.date.replaceAll("-","");
  try {
    const payload=await get(BASE+"/data/point/"+job.station.id+"/"+ymd+"_"+hh+".json");
    return {stationId:job.station.id,date:job.date,hour:hh,ok:true,rows:parseAmedasPointBlock(payload)};
  } catch(e) {
    return {stationId:job.station.id,date:job.date,hour:hh,ok:false,error:String(e)};
  }
});
const stationResults=STATIONS.map(s=>{
  const own=blocks.filter(x=>x.stationId===s.id);
  const rows=own.filter(x=>x.ok).flatMap(x=>x.rows).filter(x=>x.time.endsWith(":00"));
  const dedup=[...new Map(rows.map(x=>[x.time,x])).values()].sort((a,b)=>a.time.localeCompare(b.time));
  const valid=k=>dedup.filter(x=>x[k]?.usable&&Number.isFinite(x[k]?.value)).length;
  return {stationId:s.id,name:s.name,metadata:metadata.find(x=>x.id===s.id),expectedBlocks:56,successfulBlocks:own.filter(x=>x.ok).length,
    failedBlocks:own.filter(x=>!x.ok).map(x=>({date:x.date,hour:x.hour,error:x.error})),
    returnedHourlyRows:dedup.length,expectedHourlyRows:168,
    validHourly:{precipitation1h:valid("precipitation1h"),temperature:valid("temperature"),windSpeed:valid("windSpeed")},
    supportsTemperature:s.elements.includes("temperature"),supportsPrecipitation:true};
});
const byId=new Map(stationResults.map(x=>[x.stationId,x]));
const regionResults=REGIONS.map(r=>{
  const assignment={};
  for(const element of ["precipitation","temperature"]) assignment[element]=r[element].map(id=>{
    const st=STATIONS.find(x=>x.id===id), result=byId.get(id);
    return {stationId:id,name:st.name,distanceKm:Number(distanceKm(r,st).toFixed(2)),metadataMatch:result.metadata.metadataMatch,
      successfulBlocks:result.successfulBlocks,validHourlyCount:result.validHourly[element==="temperature"?"temperature":"precipitation1h"]};
  });
  return {regionId:r.id,label:r.label,representativePoint:{latitude:r.latitude,longitude:r.longitude},assignments:assignment};
});
const metadataPass=metadata.every(x=>x.metadataFound&&x.metadataMatch);
const blockPass=stationResults.every(x=>x.successfulBlocks===56);\nconst rowPass=stationResults.every(x=>x.returnedHourlyRows>=150);
const report={
  schemaVersion:1,auditType:"okinawa-five-region-jma-station-metadata-and-live-coverage",
  source:"Japan Meteorological Agency AMeDAS official station table and point-data feed",
  sourceUrls:["https://www.jma.go.jp/jma/kishou/know/amedas/ame_master.pdf","https://www.jma.go.jp/bosai/amedas/"],
  retrievedAt:new Date().toISOString(),latestJmaTime:latestTime,period:{startDate,endDate,days:7,expectedHourlyRows:168},
  scope:"Five Okinawa subregions; station assignments are regional proxies, not course sensors.",
  summary:{regionCount:REGIONS.length,stationCount:STATIONS.length,expectedBlocks:jobs.length,successfulBlocks:blocks.filter(x=>x.ok).length,
    failedBlocks:blocks.filter(x=>!x.ok).length,metadataMatchedStations:metadata.filter(x=>x.metadataMatch).length,
    metadataPass,blockPass,rowPass,minimumHourlyRows:150,stationsWithMinimumHourlyRows:stationResults.filter(x=>x.returnedHourlyRows>=150).length,allRequiredChecksPass:metadataPass&&blockPass&&rowPass},
  regions:regionResults,stations:stationResults,
  limitations:["This is a current seven-day feed availability and station-metadata check, not the 1991-2020 historical daily ObsDL audit.",
    "The JMA AMeDAS point JSON feed is an undocumented website endpoint and may change.",
    "Rainfall-only stations are assigned only to precipitation; temperature uses a separate nearby four-element station.",
    "No station is approved for climate-baseline validation until historical daily PRCP/TMAX/TMIN records, JMA quality codes and homogeneity numbers are audited."]
};
const out="data/audits/okinawa-five-region-jma-station-audit.json";
await fs.mkdir("data/audits",{recursive:true});
await fs.writeFile(out,JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report.summary,null,2));
if(!report.summary.allRequiredChecksPass) process.exitCode=1;
