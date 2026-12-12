const VC_ENDPOINT="https://weather.visualcrossing.com/VisualCrossingWebServices/rest/services/timeline";
const FORECA_ENDPOINT="https://weatherapi.foreca.net/api/v1";

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function readJson(url,options={}) {
  const maxAttempts=4;
  for(let attempt=0;attempt<maxAttempts;attempt++){
    let response;
    try{
      response=await fetch(url,{...options,signal:AbortSignal.timeout(45000)});
    }catch(error){
      if(attempt===maxAttempts-1)throw error;
      await sleep(Math.min(20000,2000*Math.pow(2,attempt)));
      continue;
    }
    if(response.ok)return response.json();
    const status=response.status,body=(await response.text()).slice(0,300);
    if(status!==429&&status<500)throw new Error("HTTP "+status+" "+body);
    if(attempt===maxAttempts-1)throw new Error("HTTP "+status+" "+body);
    const retryAfter=Number(response.headers.get("retry-after"));
    const waitMs=Number.isFinite(retryAfter)&&retryAfter>0
      ?Math.min(60000,retryAfter*1000)
      :Math.min(30000,5000*Math.pow(2,attempt));
    console.warn("Weather API HTTP "+status+"; retry "+(attempt+1)+"/"+(maxAttempts-1)+" after "+waitMs+"ms");
    await sleep(waitMs);
  }
  throw new Error("Weather API request exhausted retries");
}
const finite=value=>typeof value==="number"&&Number.isFinite(value);
export async function fetchVisualCrossing(course,{apiKey,fetchImpl=readJson,startDate,endDate}={}) {
  if(!apiKey) throw new Error("VISUAL_CROSSING_API_KEY missing");
  const location=encodeURIComponent(course.latitude+","+course.longitude);
  const url=new URL(VC_ENDPOINT+"/"+location+"/"+startDate+"/"+endDate);
  for(const [k,v] of Object.entries({key:apiKey,unitGroup:"metric",include:"hours,days",contentType:"json",elements:"datetime,temp,feelslike,precip,precipprob,conditions,icon,tempmax,tempmin"}))url.searchParams.set(k,v);
  const payload=await fetchImpl(url);
  const hours=(payload.days||[]).flatMap(day=>(day.hours||[]).map(hour=>({
    time:day.datetime+"T"+hour.datetime,
    temperature:finite(hour.temp)?hour.temp:null,
    feelsLike:finite(hour.feelslike)?hour.feelslike:null,
    precipitation:finite(hour.precip)?hour.precip:null,
    precipitationProbability:finite(hour.precipprob)?hour.precipprob:null,
    conditions:hour.conditions||day.conditions||null,
    icon:hour.icon||day.icon||null
  })));
  return {provider:"Visual Crossing",retrievedAt:new Date().toISOString(),timezone:payload.timezone||course.timezone,latitude:course.latitude,longitude:course.longitude,daily:(payload.days||[]).map(d=>({date:d.datetime,high:finite(d.tempmax)?d.tempmax:null,low:finite(d.tempmin)?d.tempmin:null,conditions:d.conditions||null,precipitation:finite(d.precip)?d.precip:null,precipitationProbability:finite(d.precipprob)?d.precipprob:null})),hourly:hours};
}
export async function fetchForeca(course,{apiKey,fetchImpl=readJson,periods=169}={}) {
  if(!apiKey) throw new Error("FORECA_API_KEY missing");
  const location=course.longitude+","+course.latitude;
  const url=new URL(FORECA_ENDPOINT+"/forecast/hourly/"+location);
  url.searchParams.set("periods",String(Math.min(169,Math.max(1,periods))));
  url.searchParams.set("tz",course.timezone||"UTC");
  const payload=await fetchImpl(url,{headers:{Authorization:"Bearer "+apiKey}});
  await sleep(1500);
  const dailyUrl=new URL(FORECA_ENDPOINT+"/forecast/daily/"+location);
  dailyUrl.searchParams.set("periods","15");
  dailyUrl.searchParams.set("tz",course.timezone||"UTC");
  dailyUrl.searchParams.set("dataset","full");
  const dailyPayload=await fetchImpl(dailyUrl,{headers:{Authorization:"Bearer "+apiKey}});
  await sleep(1500);
  const threeHourlyUrl=new URL(FORECA_ENDPOINT+"/forecast/3hourly/"+location);
  threeHourlyUrl.searchParams.set("periods","113");
  threeHourlyUrl.searchParams.set("tz",course.timezone||"UTC");
  const threeHourlyPayload=await fetchImpl(threeHourlyUrl,{headers:{Authorization:"Bearer "+apiKey}});
  const hours=(payload.forecast||[]).map(h=>({
    time:h.time,
    temperature:finite(h.temperature)?h.temperature:null,
    feelsLike:finite(h.feelsLikeTemp)?h.feelsLikeTemp:null,
    precipitation:finite(h.precipAccum)?h.precipAccum:null,
    precipitationProbability:finite(h.precipProb)?h.precipProb:null,
    conditions:h.symbolPhrase||h.symbol||null,
    symbol:h.symbol||null
  }));
  const threeHourly=(threeHourlyPayload.forecast||[]).map(h=>({time:h.time,temperature:finite(h.temperature)?h.temperature:null,feelsLike:finite(h.feelsLikeTemp)?h.feelsLikeTemp:null,precipitation:finite(h.precipAccum)?h.precipAccum:null,precipitationProbability:finite(h.precipProb)?h.precipProb:null,conditions:h.symbolPhrase||h.symbol||null,symbol:h.symbol||null,resolutionHours:3}));
  const daily=(dailyPayload.forecast||[]).map(d=>({date:d.date,high:finite(d.maxTemp)?d.maxTemp:null,low:finite(d.minTemp)?d.minTemp:null,feelsLikeHigh:finite(d.maxFeelsLikeTemp)?d.maxFeelsLikeTemp:null,precipitation:finite(d.precipAccum)?d.precipAccum:null,precipitationProbability:finite(d.precipProb)?d.precipProb:null,conditions:d.symbolPhrase||d.symbol||null,confidence:d.confidence||null}));
  return {provider:"Foreca",retrievedAt:new Date().toISOString(),timezone:course.timezone,latitude:course.latitude,longitude:course.longitude,hourly:hours,threeHourly,daily};
}
export function buildMultiSourceComparison(sources) {
  const byTime=new Map();
  for(const [provider,result] of Object.entries(sources))for(const row of result?.hourly||[]){
    const time=String(row.time||"").slice(0,16);
    if(!time)continue;
    if(!byTime.has(time))byTime.set(time,{time,sources:{}});
    byTime.get(time).sources[provider]=row;
  }
  return [...byTime.values()].sort((a,b)=>a.time.localeCompare(b.time)).map(row=>{
    const temps=Object.values(row.sources).map(x=>x.temperature).filter(finite);
    const rain=Object.values(row.sources).map(x=>x.precipitationProbability).filter(finite);
    return {...row,temperatureMean:temps.length?temps.reduce((a,b)=>a+b,0)/temps.length:null,temperatureSpread:temps.length>1?Math.max(...temps)-Math.min(...temps):null,rainProbabilityMean:rain.length?rain.reduce((a,b)=>a+b,0)/rain.length:null,availableSources:temps.length};
  });
}
