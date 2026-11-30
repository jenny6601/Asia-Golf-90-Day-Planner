const finite=value=>typeof value==="number"&&Number.isFinite(value);
const REQUIRED_FIELDS=["rain","mm","temp"];
/**
 * A six-hour playability result is valid only when every expected hour has
 * finite rain probability, precipitation amount and air temperature.
 * Missing observations remain missing; they are never treated as dry weather.
 */
export function assessSixHourDataCompleteness(records,expectedHours=6){
 if(!Array.isArray(records)||!Number.isInteger(expectedHours)||expectedHours<1){
  throw new TypeError("records and expectedHours are invalid");
 }
 const validHours=records.length;
 const missingMetrics=[...new Set(REQUIRED_FIELDS.filter(field=>records.length!==expectedHours||records.some(row=>!finite(row?.[field]))))];
 return {complete:records.length===expectedHours&&missingMetrics.length===0,validHours,expectedHours,missingMetrics};
}
