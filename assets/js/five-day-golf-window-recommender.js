/**
 * Five-day / four-night golf travel-window ranking.
 *
 * Ranks regional windows using available long-range evidence only:
 * - EC46 weekly tendency summaries (D17-D45)
 * - Native EC46 daily precipitation on D44-D45, when present
 * - SEAS5 monthly tendency summaries (D46-D90)
 * - ERA5 same-season historical wet-day frequency and mean daily rainfall
 *
 * This is a transparent planning heuristic, not a calibrated weather probability
 * and not a day-by-day deterministic forecast. The three golf days are days 2-4
 * of each five-day travel window.
 */
const finite = Number.isFinite;
const clamp = (value,min,max)=>Math.min(max,Math.max(min,value));
const addDays=(date,days)=>{const d=new Date(date+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
const leadDay=(date,today)=>Math.round((Date.parse(date+"T12:00:00Z")-Date.parse(today+"T12:00:00Z"))/86400000)+1;
const round=(value,digits=1)=>finite(value)?Number(value.toFixed(digits)):null;

function periodForDate(periods,date){
 return periods.find(period=>period.startDate<=date&&period.endDate>=date)||null;
}
function dailySignalFor(signals,date){
 return (Array.isArray(signals)?signals:[]).find(signal=>signal.date===date&&(signal.available===true||signal.safetyEvidence))||null;
}
function rainPenalty(day){
 const historical=day.historical;
 const frequency=historical?.rainFrequencyPct;
 const meanRain=historical?.meanDailyRainMm;
 let penalty=0,parts=0;
 if(finite(frequency)){penalty+=clamp(frequency,0,100)*0.65;parts+=0.65;}
 if(finite(meanRain)){penalty+=clamp(meanRain/10*100,0,100)*0.35;parts+=0.35;}
 return parts?{value:penalty/parts,coverage:parts}:null;
}
function assessGolfDay(region,date,{coldPenaltyModerate=10,coldPenaltySevere=20}={}){
 const period=periodForDate(region.outlook?.periods||[],date);
 const daily=dailySignalFor(region.dailySignals,date);
 const historicalDay=(region.historicalDays||[]).find(row=>row.date===date)||null;
 const safety=dailySignalFor(region.safetySignals,date);
 const safetyEvidence=safety?.safetyEvidence;
 const lowTemp=safety?.fields?.temperature_2m_min;
 const weatherCode=safety?.fields?.weather_code;
 const snowRisk=region.countryCode==="JP"||region.countryCode==="KR"
  ?(safety?.snow?.snowRisk===true||[71,73,75,77,85,86].includes(Number(weatherCode))):false;
 const safetyAvailable=safetyEvidence?.dailySafetyAvailable===true&&finite(lowTemp);
 const coldRisk=safetyAvailable&&lowTemp<=0;
 const safetyVeto=safetyAvailable&&(coldRisk||snowRisk);
 const historical=historicalDay?{rainFrequencyPct:finite(historicalDay.rainFrequency)?historicalDay.rainFrequency: null,meanDailyRainMm:historicalDay.rainMean}:period?.historical||null;
 const penalty=rainPenalty({historical});
 let modelAdjustment=0,modelEvidence=false,modelLabel="季節訊號不足";
 if(daily){
  const amount=daily.fields?.precipitation_sum;
  if(finite(amount)){modelAdjustment=amount>=10?22:amount>=5?14:amount>=1?7:0;modelEvidence=true;modelLabel=amount>=10?"EC46 日資料偏濕":amount>=1?"EC46 日資料有降雨":"EC46 日資料降雨較少";}
 } else if(period?.tendency){
  if(period.tendency==="偏濕訊號"){modelAdjustment=18;modelEvidence=true;}
  else if(period.tendency==="偏乾訊號"){modelAdjustment=-8;modelEvidence=true;}
  else {modelEvidence=false;}
  modelLabel=period.tendency;
 }
 const historicalPenalty=penalty?.value??null;
 const historicalMeanHighC=finite(historicalDay?.highMean)?historicalDay.highMean:null;
 const historicalMeanLowC=finite(historicalDay?.lowMean)?historicalDay.lowMean:null;
 // Golf suitability is assessed for daytime play. Use historical daytime high
 // as a modest secondary penalty; overnight low is context only.
 const daytimeColdPenalty=historicalMeanHighC===null?0:historicalMeanHighC<5?coldPenaltySevere:historicalMeanHighC<10?coldPenaltyModerate:0;
 const base=historicalPenalty===null?null:clamp(100-historicalPenalty-modelAdjustment-daytimeColdPenalty,0,100);
 return {
  date,leadDay:leadDay(date,region.today),periodType:period?.periodType||null,
  safetyEvidenceAvailable:safetyAvailable,minimumTemperatureC:finite(lowTemp)?lowTemp:null,
  coldRisk,snowRisk,safetyVeto,safetyVetoReason:!safetyAvailable?"安全資料不足":coldRisk?"最低溫≤0°C":snowRisk?"日本／韓國降雪訊號":null,
  periodStartDate:period?.startDate||null,periodEndDate:period?.endDate||null,
  modelFamily:daily?.model||period?.modelFamily||null,
  historicalWetFrequencyPct:finite(historical?.rainFrequencyPct)?historical.rainFrequencyPct:null,
  historicalMeanDailyRainMm:finite(historical?.meanDailyRainMm)?historical.meanDailyRainMm:null,
  historicalMeanHighC,
  historicalMeanLowC,
  daytimeColdPenalty,
  ec46DailyRainMm:finite(daily?.fields?.precipitation_sum)?daily.fields.precipitation_sum:null,
  modelTendency:modelLabel,
  planningScore:round(base,1),
  historicalEvidence:penalty!==null,
  modelEvidence
 };
}
function confidenceFor(days){
 const historical=days.filter(day=>day.historicalEvidence).length;
 const modelPeriods=new Set(days.filter(day=>day.modelEvidence&&day.periodStartDate&&day.periodEndDate).map(day=>day.modelFamily+"|"+day.periodStartDate+"|"+day.periodEndDate)).size;
 const nativeDaily=days.filter(day=>finite(day.ec46DailyRainMm)).length;
 // A weekly/monthly tendency is one period-level signal, even when it spans
 // all three golf days. It must not be counted as three independent forecasts.
 if(historical===3&&nativeDaily>=2)return "較完整";
 if(historical>=2&&modelPeriods>=1)return "中等";
 if(historical>=2||modelPeriods>=1||nativeDaily>=1)return "有限";
 return "不足";
}
function summarizeWindow(days){
 const scores=days.map(day=>day.planningScore).filter(finite);
 const rain=days.map(day=>day.ec46DailyRainMm).filter(finite);
 const wet=days.filter(day=>day.modelTendency.includes("偏濕")||day.modelTendency.includes("有降雨")).length;
 return {
  planningScore:scores.length===3?round(scores.reduce((a,b)=>a+b,0)/3,1):null,
  historicalEvidenceDays:days.filter(day=>day.historicalEvidence).length,
  modelEvidenceDays:days.filter(day=>day.modelEvidence).length,
  observedEC46DailyRainDays:rain.length,
  ec46RainTotalMm:rain.length?round(rain.reduce((a,b)=>a+b,0),1):null,
  modelWetSignalDays:wet,
  confidence:confidenceFor(days)
 };
}

/**
 * @param {object} region one row from asia-80-region-d17-d90-outlook.json
 * @param {object} options optional {topN=3, minLeadDay=17, maxLeadDay=90}
 */
export function rankFiveDayGolfWindows(region,{topN=3,minLeadDay=17,maxLeadDay=90,coldPenaltyModerate=10,coldPenaltySevere=20}={}){
 if(!region||typeof region.today!=="string"||!region.outlook)throw new TypeError("region must include today and outlook");
 if(!Number.isInteger(topN)||topN<1)throw new TypeError("topN must be a positive integer");
 const periods=region.outlook.periods||[];
 const windows=[];
 for(let start=minLeadDay;start<=maxLeadDay-4;start++){
  const dates=Array.from({length:5},(_,i)=>addDays(region.today,start+i-1));
  const golfDates=dates.slice(1,4);
  const days=golfDates.map(date=>assessGolfDay(region,date,{coldPenaltyModerate,coldPenaltySevere}));
  const summary=summarizeWindow(days);
  const safetyComplete=days.length===3&&days.every(day=>day.safetyEvidenceAvailable);
  const safetyVeto=days.some(day=>day.safetyVeto);
  const covered=days.filter(day=>day.historicalEvidence||day.modelEvidence).length;
  windows.push({
   startDate:dates[0],endDate:dates[4],
   departureLeadDay:start,returnLeadDay:start+4,
   golfDates,travelDays:5,nights:4,golfDays:3,
   days,coverageDays:covered,safetyComplete,safetyVeto,
   safetyVetoReasons:[...new Set(days.map(day=>day.safetyVetoReason).filter(Boolean))],
   ...summary
  });
 }
 const eligible=windows.filter(window=>window.planningScore!==null&&window.confidence!=="不足"&&
  window.days.length===3&&window.days.every(day=>day.safetyEvidenceAvailable&&!day.safetyVeto));
 eligible.sort((a,b)=>(b.planningScore-a.planningScore)||(b.coverageDays-a.coverageDays)||(a.departureLeadDay-b.departureLeadDay));
 const monthBuckets=new Map();
 for(const candidate of eligible){
  const month=candidate.startDate.slice(0,7);
  if(!monthBuckets.has(month))monthBuckets.set(month,[]);
  monthBuckets.get(month).push(candidate);
 }
 const monthlyRecommendations=[...monthBuckets.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([month,candidates])=>{
  const selected=[];
  for(const candidate of candidates){
   if(selected.every(item=>Math.abs(item.departureLeadDay-candidate.departureLeadDay)>=5)){
    selected.push({...candidate,rank:selected.length+1});
    if(selected.length>=topN)break;
   }
  }
  const hasLimitedEvidence=selected.some(item=>item.confidence==="有限");
  const status=!selected.length?"insufficient_evidence":(selected.length<topN||hasLimitedEvidence)?"limited_evidence":"ranked";
  return {month,candidatesEvaluated:windows.filter(window=>window.startDate.slice(0,7)===month).length,eligibleWindows:candidates.length,status,recommendations:selected};
 });
 const recommendedMonths=monthlyRecommendations.filter(item=>item.recommendations.length>0).length;
 const totalRecommendations=monthlyRecommendations.reduce((sum,item)=>sum+item.recommendations.length,0);
 return {
  schemaVersion:2,engine:"FIVE_DAY_FOUR_NIGHT_THREE_GOLF_DAY_MONTHLY_RANKER",
  countryCode:region.countryCode,subregionId:region.subregionId,today:region.today,
  policy:"For each departure calendar month, rank up to three non-overlapping five-day/four-night windows; golf days are days 2-4; no daily probabilities fabricated",
  candidatesEvaluated:windows.length,eligibleWindows:eligible.length,
  excludedForSafetyVeto:windows.filter(window=>window.safetyVeto).length,
  skippedForMissingSafetyEvidence:windows.filter(window=>!window.safetyComplete).length,
  recommendedMonths,totalRecommendations,
  status:totalRecommendations?"ranked":"insufficient_evidence",
  monthlyRecommendations,
  limitations:["Top 3 are ranked independently within each departure month and each subregion.","Planning score is a relative heuristic, not a probability of playable weather.","Every golf day (travel days 2-4) requires daily safety evidence; missing evidence skips the entire five-day window.","Minimum temperature <=0°C vetoes the entire five-day window.","Any snowfall signal in Japan or Korea vetoes the entire five-day window; snowfall amount and snow depth are not used.","Historical daytime high below 10C receives a 10-point penalty; below 5C receives a 20-point penalty.","Weekly/monthly model signals are regional tendencies, not daily forecasts.","A month without sufficient evidence is not ranked."]
 };
}
