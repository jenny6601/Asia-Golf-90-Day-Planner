import { rankFiveDayGolfWindows } from "./five-day-golf-window-recommender.js";

const EXPECTED={JP:37,KR:6,CN:7,VN:6,TH:7,MY:8,SG:1,ID:8};

/**
 * Builds monthly Top 3 travel windows independently for each of 80 subregions.
 * No cross-country ranking and no country-level shortlist are produced.
 * Users choose country, subregion and month in the App.
 */
export function buildEightCountryGolfRecommendations(regions,{topPerMonth=3}={}){
 if(!Array.isArray(regions)||regions.length!==80)throw new TypeError("exactly 80 regional outlooks are required");
 if(!Number.isInteger(topPerMonth)||topPerMonth<1)throw new TypeError("topPerMonth must be a positive integer");
 const seen=new Set(),counts=Object.fromEntries(Object.keys(EXPECTED).map(code=>[code,0]));
 const regionResults=[];
 for(const region of regions){
  const code=region?.countryCode,id=region?.subregionId;
  if(!Object.hasOwn(EXPECTED,code))throw new Error("unexpected countryCode: "+code);
  if(typeof id!=="string"||!id||seen.has(id))throw new Error("missing or duplicate subregionId: "+id);
  seen.add(id);counts[code]++;
  const result=rankFiveDayGolfWindows(region,{topN:topPerMonth});
  regionResults.push({...result,subregionId:id,countryCode:code});
 }
 for(const [code,expected] of Object.entries(EXPECTED))if(counts[code]!==expected)throw new Error(code+" expected "+expected+" regions, got "+counts[code]);
 const monthCount=new Set(regionResults.flatMap(region=>region.monthlyRecommendations.map(item=>item.month))).size;
 return {
  schemaVersion:2,engine:"ASIA_EIGHT_COUNTRY_80_SUBREGION_MONTHLY_TOP3",
  generatedAt:new Date().toISOString(),
  scope:"80 subregions independently; monthly Top 3 within each subregion",
  selectionPolicy:"Users choose country, subregion and month; no global or country-level recommendations",
  itineraryPolicy:{travelDays:5,nights:4,golfDays:3,golfDaysPosition:"days 2-4"},
  scoringDisclaimer:"Relative regional planning heuristic, not a playable-weather probability or verified forecast accuracy.",
  totalRegions:regionResults.length,countryCounts:counts,
  summary:{
   regionsWithRecommendations:regionResults.filter(row=>row.totalRecommendations>0).length,
   regionsWithoutSufficientEvidence:regionResults.filter(row=>row.totalRecommendations===0).length,
   monthlyBuckets:regionResults.reduce((sum,row)=>sum+row.monthlyRecommendations.length,0),
   monthsRepresented:monthCount,
   totalMonthlyRecommendations:regionResults.reduce((sum,row)=>sum+row.totalRecommendations,0)
  },
  regions:regionResults
 };
}
