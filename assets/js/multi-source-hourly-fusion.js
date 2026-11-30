const finite=value=>typeof value==="number"&&Number.isFinite(value);
const median=values=>{
 const sorted=values.filter(finite).sort((a,b)=>a-b);
 if(!sorted.length)return null;
 const mid=Math.floor(sorted.length/2);
 return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
};
const hourKey=value=>String(value||"").slice(0,13);

/**
 * Merge Open-Meteo hourly records with exact-time Visual Crossing / Foreca
 * records. Foreca 3-hour records are used only at their actual timestamps;
 * no hourly interpolation or synthetic zero values are created.
 */
export function fuseHourlyCourseRecords(openMeteoRecords=[],snapshot,date){
 if(!Array.isArray(openMeteoRecords))return [];
 const vc=snapshot?.sources?.visualCrossing,foreca=snapshot?.sources?.foreca;
 return openMeteoRecords.map(record=>{
  const timeKey=date+"T"+String(record.time||"").slice(0,2);
  const vcRow=(vc?.hourly||[]).find(row=>hourKey(row.time)===timeKey)||null;
  const forecaRow=(foreca?.hourly||[]).find(row=>hourKey(row.time)===timeKey)
   ||(foreca?.threeHourly||[]).find(row=>hourKey(row.time)===timeKey)||null;
  const sources=[record,vcRow,forecaRow];
  const metric=(key,providerKey)=>median(sources.map((source,index)=>{
   if(index===0)return source?.[key];
   return source?.[providerKey];
  }));
  const temperature=metric("temp","temperature");
  const feelsLike=median([record.feel,vcRow?.feelsLike,forecaRow?.feelsLike]);
  const rainProbability=median([record.rain,vcRow?.precipitationProbability,forecaRow?.precipitationProbability]);
  const precipitation=median([record.mm,vcRow?.precipitation,forecaRow?.precipitation]);
  return {
   ...record,
   temp:temperature,
   feel:feelsLike,
   rain:rainProbability,
   mm:precipitation,
   fusion:{method:"median-available-sources",sourceCount:{
    temperature:[record.temp,vcRow?.temperature,forecaRow?.temperature].filter(finite).length,
    feelsLike:[record.feel,vcRow?.feelsLike,forecaRow?.feelsLike].filter(finite).length,
    rainProbability:[record.rain,vcRow?.precipitationProbability,forecaRow?.precipitationProbability].filter(finite).length,
    precipitation:[record.mm,vcRow?.precipitation,forecaRow?.precipitation].filter(finite).length
   },providers:{
    openMeteo:true,visualCrossing:!!vcRow,foreca:!!forecaRow
   }}
  };
 });
}
