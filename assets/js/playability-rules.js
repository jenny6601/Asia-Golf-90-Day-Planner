// Shared daily safety overrides for all eight supported countries.
// Snow is a hard override only for Japan and Korea, based solely on an
// actual forecast snow weather code; snowfall amount and snow depth are ignored.
const SNOW_COUNTRIES=new Set(["JP","KR"]);
const SNOW_WEATHER_CODES=new Set([71,73,75,77,85,86]);
export function assessEnvironmentalUnsuitability({countryCode,lowTemp,weatherCodes}={}){
 const freezingRisk=Number.isFinite(lowTemp)&&lowTemp<=0;
 const codes=Array.isArray(weatherCodes)?weatherCodes:[weatherCodes];
 const snowRisk=SNOW_COUNTRIES.has(countryCode)&&codes.some(code=>SNOW_WEATHER_CODES.has(Number(code)));
 return {freezingRisk,snowRisk,unsuitable:freezingRisk||snowRisk};
}

/**
 * Only actual daily forecast weather codes can trigger snow unsuitability.
 * Historical/seasonal snowfall normals are context, not a daily forecast.
 * Temperature safety applies to forecasts and long-range daily estimates.
 */
export function assessDailyEnvironmentalUnsuitability({countryCode,lowTemp,weatherCodes,actualForecast=false}={}){
 return assessEnvironmentalUnsuitability({
  countryCode,
  lowTemp,
  weatherCodes:actualForecast?weatherCodes:[]
 });
}
