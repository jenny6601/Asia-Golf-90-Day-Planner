const DATA_URL="./data/asia-80-region-monthly-top3-display-policy.json";
let cachedPromise=null;

/**
 * Load the generated 80-region monthly Top 3 dataset from the same-origin App data folder.
 * No fallback ranking or synthetic data is generated when the file is absent.
 */
export async function loadMonthlyTop3Dataset({fetchImpl=globalThis.fetch,url=DATA_URL,forceReload=false}={}){
 if(typeof fetchImpl!=="function")throw new TypeError("A fetch implementation is required");
 if(forceReload)cachedPromise=null;
 if(!cachedPromise){
  cachedPromise=(async()=>{
   const response=await fetchImpl(url,{cache:"no-cache"});
   if(!response?.ok)throw new Error("Monthly Top 3 data unavailable: HTTP "+(response?.status??"unknown"));
   const dataset=await response.json();
   if(dataset?.product!=="ASIA_80_REGION_MONTHLY_TOP3_WITH_DISPLAY_POLICY"||
      dataset?.displayPolicy?.applied!==true||
      dataset?.totalRegions!==80||
      !Array.isArray(dataset.regions)||dataset.regions.length!==80){
    throw new Error("Monthly Top 3 data failed the App runtime contract");
   }
   return dataset;
  })().catch(error=>{cachedPromise=null;throw error});
 }
 return cachedPromise;
}

export function resetMonthlyTop3DatasetCache(){cachedPromise=null;}
