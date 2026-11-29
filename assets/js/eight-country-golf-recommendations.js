import { rankFiveDayGolfWindows } from "./five-day-golf-window-recommender.js";

const COUNTRY_NAMES={JP:"日本",KR:"韓國",CN:"中國",VN:"越南",TH:"泰國",MY:"馬來西亞",SG:"新加坡",ID:"印尼"};
const EXPECTED={JP:37,KR:6,CN:7,VN:6,TH:7,MY:8,SG:1,ID:8};

/**
 * Batch-rank all 80 regional outlooks and aggregate country/global climate-only
 * shortlists. Does not infer travel cost, flights, entry requirements or course
 * availability. Scores are planning heuristics, not probabilities.
 */
export function buildEightCountryGolfRecommendations(regions,{topPerRegion=3,topPerCountry=3,topGlobal=10}={}){
 if(!Array.isArray(regions)||regions.length!==80)throw new TypeError("exactly 80 regional outlooks are required");
 const seen=new Set(),counts=Object.fromEntries(Object.keys(EXPECTED).map(code=>[code,0]));
 const regionResults=[];
 for(const region of regions){
  const code=region?.countryCode,id=region?.subregionId;
  if(!Object.hasOwn(EXPECTED,code))throw new Error("unexpected countryCode: "+code);
  if(typeof id!=="string"||!id||seen.has(id))throw new Error("missing or duplicate subregionId: "+id);
  seen.add(id);counts[code]++;
  const result=rankFiveDayGolfWindows(region,{topN:topPerRegion});
  regionResults.push({...result,subregionId:id,countryCode:code});
 }
 for(const [code,expected] of Object.entries(EXPECTED))if(counts[code]!==expected)throw new Error(code+" expected "+expected+" regions, got "+counts[code]);
 const ranked=regionResults.flatMap(region=>region.recommendations.map(window=>({
  countryCode:region.countryCode,countryName:COUNTRY_NAMES[region.countryCode],
  subregionId:region.subregionId,today:region.today,...window
 })));
 const sort=(a,b)=>(b.planningScore-a.planningScore)||(b.coverageDays-a.coverageDays)||(a.departureLeadDay-b.departureLeadDay);
 const byCountry={};
 for(const code of Object.keys(EXPECTED)){
  const candidates=ranked.filter(row=>row.countryCode===code).sort(sort);
  const selected=[];
  for(const candidate of candidates){
   if(selected.every(item=>item.subregionId!==candidate.subregionId||Math.abs(item.departureLeadDay-candidate.departureLeadDay)>=5)){
    selected.push({...candidate,rank:selected.length+1});
    if(selected.length>=topPerCountry)break;
   }
  }
  byCountry[code]={countryName:COUNTRY_NAMES[code],regionsEvaluated:counts[code],eligibleWindows:candidates.length,recommendations:selected};
 }
 const globalCandidates=[...ranked].sort(sort),global=[];
 for(const candidate of globalCandidates){
  if(global.every(item=>item.subregionId!==candidate.subregionId||Math.abs(item.departureLeadDay-candidate.departureLeadDay)>=5)){
   global.push({...candidate,rank:global.length+1});
   if(global.length>=topGlobal)break;
  }
 }
 return {
  schemaVersion:1,engine:"ASIA_EIGHT_COUNTRY_FIVE_DAY_GOLF_TRAVEL_RANKER",
  generatedAt:new Date().toISOString(),scope:"eight countries / 80 subregions",
  itineraryPolicy:{travelDays:5,nights:4,golfDays:3,golfDaysPosition:"days 2-4"},
  comparisonBasis:"regional climate and seasonal-weather evidence only",
  notIncluded:["airfare","hotel cost","travel time","visa/entry requirements","golf course availability","tee times"],
  scoringDisclaimer:"Relative heuristic score, not a playable-weather probability or verified forecast accuracy.",
  totalRegions:regionResults.length,
  countryCounts:counts,
  summary:{
   rankedRegions:regionResults.filter(row=>row.status==="ranked").length,
   limitedEvidenceRegions:regionResults.filter(row=>row.status==="limited_evidence").length,
   insufficientEvidenceRegions:regionResults.filter(row=>row.status==="insufficient_evidence").length,
   regionalRecommendations:ranked.length
  },
  globalTopWindows:global,
  byCountry,
  regions:regionResults
 };
}
