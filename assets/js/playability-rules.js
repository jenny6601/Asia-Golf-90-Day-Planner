// Shared daily safety overrides for all eight supported countries.
// Snow is a hard override only for Japan and Korea, based solely on an
// actual forecast snow weather code; snowfall amount and snow depth are ignored.
const SNOW_COUNTRIES=new Set(["JP","KR"]);
const SNOW_WEATHER_CODES=new Set([71,73,75,77,85,86]);
export function assessEnvironmentalUnsuitability({countryCode,lowTemp,weatherCodes,snowfall}={}){
 const freezingRisk=Number.isFinite(lowTemp)&&lowTemp<=0;
 const codes=Array.isArray(weatherCodes)?weatherCodes:[weatherCodes];
 const snowRisk=SNOW_COUNTRIES.has(countryCode)&&(codes.some(code=>SNOW_WEATHER_CODES.has(Number(code)))||(Number.isFinite(snowfall)&&snowfall>0));
 return {freezingRisk,snowRisk,unsuitable:freezingRisk||snowRisk};
}

/**
 * Only actual daily forecast weather codes can trigger snow unsuitability.
 * Historical/seasonal snowfall normals are context, not a daily forecast.
 * Temperature safety applies to forecasts and long-range daily estimates.
 */
export function assessDailyEnvironmentalUnsuitability({countryCode,lowTemp,weatherCodes,snowfall,actualForecast=false}={}){
 return assessEnvironmentalUnsuitability({
  countryCode,
  lowTemp,
  weatherCodes:actualForecast?weatherCodes:[],
  snowfall:actualForecast?snowfall:null
 });
}

/**
 * A day cannot be labelled playable when a required environmental safety
 * input is missing. Japan/Korea additionally require an actual forecast
 * weather code so an unknown snow signal is never treated as no snow.
 */
export function hasRequiredEnvironmentalSafetyData({countryCode,lowTemp,weatherCodes,actualForecast=false}={}){
 if(!Number.isFinite(lowTemp))return false;
 if(!actualForecast||!SNOW_COUNTRIES.has(countryCode))return true;
 const codes=Array.isArray(weatherCodes)?weatherCodes:[weatherCodes];
 return codes.some(code=>code!==null&&code!==undefined&&code!==""&&Number.isFinite(Number(code)));
}
