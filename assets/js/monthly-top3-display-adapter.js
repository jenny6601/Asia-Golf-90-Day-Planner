import { getMonthlyTop3, resolveMonthlyTop3Label } from "./monthly-top3-recommendations.js";

/**
 * Read-only adapter for the existing country -> subregion -> month selection flow.
 * It returns display-ready data but does not mutate the App DOM or trigger network requests.
 */
export function getMonthlyTop3DisplayModel(dataset,{countryCode,subregionId,month,subregion}={}){
  if(!dataset || dataset.product!=="ASIA_80_REGION_MONTHLY_TOP3_WITH_DISPLAY_POLICY" ||
     dataset.displayPolicy?.applied!==true) return null;
  const row=getMonthlyTop3(dataset,{countryCode,subregionId,month});
  if(!row) return null;
  const region=dataset.regions.find(item=>item.countryCode===countryCode && item.subregionId===subregionId);
  const resolved=resolveMonthlyTop3Label(row,subregion || {
    id:subregionId,countryCode,
    label:region?.subregionLabel || region?.subregionName || subregionId
  });
  if(!resolved || !resolved.displayPolicy) return null;
  return {
    countryCode,
    subregionId,
    month,
    regionLabel:resolved.regionLabel,
    qualityStatus:resolved.qualityStatus,
    qualityLabelZh:resolved.qualityLabelZh,
    guidanceZh:resolved.displayPolicy.guidanceZh,
    displayStatus:resolved.displayPolicy.status,
    retainAllTop3:resolved.displayPolicy.retainAllTop3===true,
    rankingMeaning:resolved.displayPolicy.rankingMeaning,
    recommendations:resolved.recommendations.map(item=>({
      ...item,
      displayStatus:item.displayPolicy?.status || "conditional_candidate",
      displayLabelZh:item.displayPolicy?.labelZh || "有條件候選",
      displayReasons:item.displayPolicy?.reasons || []
    })).sort((a,b)=>a.rank-b.rank)
  };
}
