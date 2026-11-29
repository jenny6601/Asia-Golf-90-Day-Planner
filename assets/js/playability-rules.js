// Shared daily safety overrides for all eight supported countries.
// Snow is a hard override only for Japan and Korea; climatological frequency
// is context, not evidence that a particular day will have snow.
const SNOW_COUNTRIES=new Set(["JP","KR"]);
const positive=value=>Number.isFinite(value)&&value>0;
const SNOW_WEATHER_CODES=new Set([71,73,75,77,85,86]);
export function assessEnvironmentalUnsuitability({countryCode,lowTemp,snowfall,snowDepth,weatherCodes}={}){
 const freezingRisk=Number.isFinite(lowTemp)&&lowTemp<=0;
 const codes=Array.isArray(weatherCodes)?weatherCodes:[weatherCodes];
 const snowCodeRisk=codes.some(code=>SNOW_WEATHER_CODES.has(code));
 const snowRisk=SNOW_COUNTRIES.has(countryCode)&&(positive(snowfall)||positive(snowDepth)||snowCodeRisk);
 return {freezingRisk,snowRisk,unsuitable:freezingRisk||snowRisk};
}

/**
 * Daily forecast snow signals are actionable; climatological snow normals are
 * not evidence of snowfall on a particular date. Temperature safety applies
 * to both forecast and long-range daily estimates.
 */
export function assessDailyEnvironmentalUnsuitability({countryCode,lowTemp,snowfall,snowDepth,weatherCodes,actualForecast=false}={}){
 return assessEnvironmentalUnsuitability({
  countryCode,
  lowTemp,
  snowfall:actualForecast?snowfall:null,
  snowDepth:actualForecast?snowDepth:null,
  weatherCodes:actualForecast?weatherCodes:[]
 });
}
