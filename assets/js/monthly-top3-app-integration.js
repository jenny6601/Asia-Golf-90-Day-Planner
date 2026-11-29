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
