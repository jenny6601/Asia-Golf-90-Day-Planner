#!/usr/bin/env node
import fs from "node:fs/promises";

const ROOT = new URL("../", import.meta.url);
const REGISTRY_URL = new URL("config/global/weather-subregions.json", ROOT);
const ENDPOINT = "https://seasonal-api.open-meteo.com/v1/seasonal";
const TARGET_IDS = [
  "JP-OKI-MAIN-CENTRAL",
  "JP-OKI-MAIN-SOUTH",
  "JP-OKI-OUTER-ISLANDS",
  "JP-OKI-YAEYAMA"
];
const DAILY_FIELDS = ["precipitation_sum", "temperature_2m_max", "temperature_2m_min"];
const finite = value => typeof value === "number" && Number.isFinite(value);

function localToday(timezone) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year:"numeric", month:"2-digit", day:"2-digit"
  }).format(new Date());
}
function addDays(date, days) {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0,10);
}
async function fetchDaily(point, timezone) {
  const params = new URLSearchParams({
    latitude:String(point.latitude),
    longitude:String(point.longitude),
    daily:DAILY_FIELDS.join(","),
    forecast_days:"46",
    models:"ecmwf_ec46",
    timezone,
    precipitation_unit:"mm",
    temperature_unit:"celsius"
  });
  const response = await fetch(ENDPOINT + "?" + params);
  if (!response.ok) throw new Error("Seasonal API HTTP " + response.status);
  return response.json();
}

const registry = JSON.parse(await fs.readFile(REGISTRY_URL,"utf8"));
const jp = registry.countries.find(group => group.countryCode === "JP");
const regions = TARGET_IDS.map(id => {
  const region = jp?.subregions?.find(item => item.id === id);
  if (!region) throw new Error("Okinawa subregion missing: " + id);
  return region;
});
const results = [];
for (const region of regions) {
  const point = region.candidateCoordinates;
  const timezone = point?.timezone || "Asia/Tokyo";
  const today = localToday(timezone);
  const targetDates = [addDays(today,43),addDays(today,44)];
  try {
    const payload = await fetchDaily(point,timezone);
    const daily = payload.daily || {};
    const times = Array.isArray(daily.time) ? daily.time : [];
    const records = targetDates.map(date => {
      const index = times.indexOf(date);
      const fields = Object.fromEntries(DAILY_FIELDS.map(key => [key,index >= 0 && finite(daily[key]?.[index]) ? daily[key][index] : null]));
      return {
        date,
        leadDay: Math.round((Date.parse(date+"T12:00:00Z")-Date.parse(today+"T12:00:00Z"))/86400000)+1,
        available: index >= 0 && Object.values(fields).some(finite),
        fields
      };
    });
    results.push({
      subregionId:region.id,
      label:region.label,
      today,
      model:payload.model || "ecmwf_ec46",
      timezone:payload.timezone || timezone,
      dailyRows:times.length,
      records
    });
  } catch(error) {
    results.push({subregionId:region.id,label:region.label,error:error instanceof Error?error.message:String(error),records:[]});
  }
}
const summary = {
  targetRegions:results.length,
  successfulRequests:results.filter(row=>!row.error).length,
  failedRequests:results.filter(row=>Boolean(row.error)).length,
  D44:{available:results.filter(row=>row.records?.[0]?.available).length,expected:results.length},
  D45:{available:results.filter(row=>row.records?.[1]?.available).length,expected:results.length}
};
const report = {
  schemaVersion:1,
  generatedAt:new Date().toISOString(),
  provider:"Open-Meteo Seasonal Forecast API",
  model:"ECMWF EC46",
  purpose:"Okinawa-only probe of native EC46 daily fields for D44-D45; no interpolation or ERA5 substitution",
  fields:DAILY_FIELDS,
  summary,
  results
};
await fs.mkdir("artifacts",{recursive:true});
await fs.writeFile("artifacts/okinawa-ec46-d44-d45-daily-probe.json",JSON.stringify(report,null,2));
console.log(JSON.stringify({summary,results:results.map(row=>({subregionId:row.subregionId,error:row.error,records:row.records}))}));
if(summary.failedRequests) process.exitCode=1;
