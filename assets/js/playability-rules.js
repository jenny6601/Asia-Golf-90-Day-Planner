// Shared daily safety overrides for all eight supported countries.
const SNOW_COUNTRIES=new Set(["JP","KR"]);
const positive=(value)=>Number.isFinite(value)&&value>0;
export function assessEnvironmentalUnsuitability({countryCode,lowTemp,snowfall,snowDepth,snowFrequency}={}){
 const freezingRisk=Number.isFinite(lowTemp)&&lowTemp<=0;
 const snowRisk=SNOW_COUNTRIES.has(countryCode)&&(positive(snowfall)||positive(snowDepth)||positive(snowFrequency));
 return {freezingRisk,snowRisk,unsuitable:freezingRisk||snowRisk};
}
