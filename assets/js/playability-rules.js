// Daily environmental safety overrides shared by all eight supported countries.
// Snow is a hard stop only for Japan and Korea, and only from an actual forecast weather code.
// Snowfall amount and snow depth are deliberately not used.
const SNOW_COUNTRIES=new Set(["JP","KR"]);
const SNOW_WEATHER_CODES=new Set([71,73,75,77,85,86]);

export function assessEnvironmentalUnsuitability({countryCode,lowTemp,weatherCodes,snowfallDayFrequency}={}){
 const freezingRisk=Number.isFinite(lowTemp)&&lowTemp<=0;
 const codes=Array.isArray(weatherCodes)?weatherCodes:[weatherCodes];
 const forecastSnow=SNOW_COUNTRIES.has(countryCode)&&codes.some(code=>SNOW_WEATHER_CODES.has(Number(code)));
 // Long-range climatology is a risk indicator, not a deterministic snowfall forecast.
 const climatologicalSnow=SNOW_COUNTRIES.has(countryCode)&&Number.isFinite(snowfallDayFrequency)&&snowfallDayFrequency>0;
 const snowRisk=forecastSnow||climatologicalSnow;
 return {freezingRisk,snowRisk,unsuitable:freezingRisk||snowRisk};
}

export function hasRequiredEnvironmentalSafetyData({countryCode,lowTemp,weatherCodes,actualForecast=false,requireSnowData=false,snowfallDayFrequency}={}){
 if(!Number.isFinite(lowTemp))return false;
 if(!SNOW_COUNTRIES.has(countryCode))return true;
 if(actualForecast){
  const codes=Array.isArray(weatherCodes)?weatherCodes:[weatherCodes];
  return codes.some(code=>code!==null&&code!==undefined&&code!==""&&Number.isFinite(Number(code)));
 }
 if(requireSnowData)return Number.isFinite(snowfallDayFrequency);
 return true;
}
