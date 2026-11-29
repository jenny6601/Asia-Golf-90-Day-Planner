import { loadMonthlyTop3Dataset } from "./monthly-top3-data-loader.js";
import { getMonthlyTop3DisplayModel } from "./monthly-top3-display-adapter.js";

/**
 * Application-facing read-only integration facade.
 * Existing screens can request the selected region/month model without
 * owning fetch, cache, policy, or ranking logic.
 */
export async function getAppMonthlyTop3Selection({
 countryCode,subregionId,month,subregion,
 fetchImpl=globalThis.fetch,url
}={}){
 if(!countryCode||!subregionId||!month)return null;
 const dataset=await loadMonthlyTop3Dataset({fetchImpl,...(url?{url}:{})});
 return getMonthlyTop3DisplayModel(dataset,{countryCode,subregionId,month,subregion});
}

/**
 * Return all months published for the selected subregion.
 * The month list is sourced from the same validated dataset as the Top 3 cards.
 */
export async function getAppMonthlyTop3Months({
 countryCode,subregionId,fetchImpl=globalThis.fetch,url
}={}){
 if(!countryCode||!subregionId)return [];
 const dataset=await loadMonthlyTop3Dataset({fetchImpl,...(url?{url}:{})});
 const region=dataset.regions.find(item=>item.countryCode===countryCode&&item.subregionId===subregionId);
 return [...new Set((region?.monthlyRecommendations||[]).map(row=>row.month).filter(x=>/^\d{4}-\d{2}$/.test(x)))].sort();
}
