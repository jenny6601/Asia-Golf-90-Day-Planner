import fs from "node:fs/promises";
import { buildRegionBatches } from "./build-provider-region-batches.mjs";

const ROOT = new URL("../", import.meta.url);
const countryCatalog = JSON.parse(await fs.readFile(new URL("config/global/courses.json", ROOT), "utf8"));
const batchNumber = Number(process.env.PROVIDER_BATCH || process.argv[2] || 0);
if (!Number.isInteger(batchNumber) || batchNumber < 1) throw new Error("Set PROVIDER_BATCH to a batch number from 1 to 8.");
const manifest = buildRegionBatches(countryCatalog, 10);
const batch = manifest.batches.find(item => item.batch === batchNumber);
if (!batch) throw new Error(`Batch ${batchNumber} does not exist; expected 1-${manifest.totalBatches}`);

const weatherApiKey = process.env.WEATHERAPI_KEY;
const openWeatherKey = process.env.OPENWEATHER_API_KEY;
if (!weatherApiKey) throw new Error("WEATHERAPI_KEY secret is missing");


const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const finite = value => typeof value === "number" && Number.isFinite(value);
async function requestJson(url, label) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(30000) });
    } catch (error) {
      if (attempt === 2) throw new Error(label + ": network error: " + error.message);
      await sleep(1500 * (attempt + 1));
      continue;
    }
    if (response.ok) return response.json();
    const body = (await response.text()).slice(0, 240);
    if (response.status !== 429 && response.status < 500) throw new Error(label + ": HTTP " + response.status + " " + body);
    if (attempt === 2) throw new Error(label + ": HTTP " + response.status + " " + body);
    await sleep(3000 * (attempt + 1));
  }
  throw new Error(label + ": retries exhausted");
}
function localDateTimeFromEpoch(seconds, offset = 0) {
  return new Date((seconds + offset) * 1000).toISOString().slice(0, 16).replace("T", " ");
}
async function fetchWeatherApi(region) {
  const url = new URL("https://api.weatherapi.com/v1/forecast.json");
  url.searchParams.set("key", weatherApiKey);
  url.searchParams.set("q", `${region.latitude},${region.longitude}`);
  url.searchParams.set("days", "14");
  url.searchParams.set("aqi", "no");
  url.searchParams.set("alerts", "no");
  const data = await requestJson(url, "WeatherAPI " + region.id);
  const daily = (data.forecast?.forecastday || []).map(row => ({
    date: row.date,
    precipitationMm: finite(row.day?.totalprecip_mm) ? row.day.totalprecip_mm : null,
    precipitationProbabilityPct: finite(row.day?.daily_chance_of_rain) ? row.day.daily_chance_of_rain : null,
    temperatureMinC: finite(row.day?.mintemp_c) ? row.day.mintemp_c : null,
    temperatureMaxC: finite(row.day?.maxtemp_c) ? row.day.maxtemp_c : null,
    condition: row.day?.condition?.text || null
  }));
  const hourly = (data.forecast?.forecastday || []).flatMap(day => (day.hour || []).map(row => ({
    time: row.time,
    precipitationMm: finite(row.precip_mm) ? row.precip_mm : null,
    precipitationProbabilityPct: finite(row.chance_of_rain) ? row.chance_of_rain : null,
    temperatureC: finite(row.temp_c) ? row.temp_c : null,
    feelsLikeC: finite(row.feelslike_c) ? row.feelslike_c : null,
    condition: row.condition?.text || null
  })));
  return { provider: "WeatherAPI", retrievedAt: new Date().toISOString(), timezone: data.location?.tz_id || region.timezone, requestedDays: 14, returnedDays: daily.length, daily, hourly };
}
async function fetchOpenWeather(region) {
  const url = new URL("https://api.openweathermap.org/data/2.5/forecast");
  url.searchParams.set("lat", String(region.latitude));
  url.searchParams.set("lon", String(region.longitude));
  url.searchParams.set("appid", openWeatherKey);
  url.searchParams.set("units", "metric");
  const data = await requestJson(url, "OpenWeather " + region.id);
  const offset = Number.isFinite(data.city?.timezone) ? data.city.timezone : 0;
  const dailyMap = new Map();
  const hourly = (data.list || []).map(row => {
    const time = localDateTimeFromEpoch(row.dt, offset);
    const date = time.slice(0, 10);
    const rain = finite(row.rain?.["3h"]) ? row.rain["3h"] : 0;
    if (!dailyMap.has(date)) dailyMap.set(date, { date, precipitationMm: 0, precipitationProbabilityPct: 0, temperatureMinC: null, temperatureMaxC: null, condition: null });
    const day = dailyMap.get(date);
    day.precipitationMm += rain;
    day.precipitationProbabilityPct = Math.max(day.precipitationProbabilityPct, finite(row.pop) ? row.pop * 100 : 0);
    const temp = row.main?.temp;
    if (finite(temp)) {
      day.temperatureMinC = day.temperatureMinC === null ? temp : Math.min(day.temperatureMinC, temp);
      day.temperatureMaxC = day.temperatureMaxC === null ? temp : Math.max(day.temperatureMaxC, temp);
    }
    if (!day.condition && row.weather?.[0]?.description) day.condition = row.weather[0].description;
    return { time, precipitationMm: rain, precipitationProbabilityPct: finite(row.pop) ? row.pop * 100 : null, temperatureC: finite(temp) ? temp : null, feelsLikeC: finite(row.main?.feels_like) ? row.main.feels_like : null, condition: row.weather?.[0]?.description || null };
  });
  const daily = [...dailyMap.values()].map(day => ({ ...day, precipitationMm: Math.round(day.precipitationMm * 100) / 100, precipitationProbabilityPct: Math.round(day.precipitationProbabilityPct) }));
  return { provider: "OpenWeather 5-day/3-hour Forecast API", retrievedAt: new Date().toISOString(), timezoneOffsetSeconds: offset, returnedDays: daily.length, returnedPeriods: hourly.length, daily, hourly };
}

const results = [];
for (const region of batch.regions) {
  const item = { countryCode: region.countryCode, subregionId: region.subregionId, regionId: region.id, representativeCourseId: region.representativeCourseId, providers: {} };
  try { item.providers.weatherApi = { status: "success", data: await fetchWeatherApi(region) }; }
  catch (error) { item.providers.weatherApi = { status: "error", error: error.message }; }
  await sleep(1000);
  if (!openWeatherKey) item.providers.openWeather = { status: "blocked", error: "OPENWEATHER_API_KEY secret is not available to this workflow run" };
  else {
    try { item.providers.openWeather = { status: "success", data: await fetchOpenWeather(region) }; }
    catch (error) { item.providers.openWeather = { status: "error", error: error.message }; }
  }
  results.push(item);
  console.log(JSON.stringify({ region: region.id, weatherApi: item.providers.weatherApi.status, openWeather: item.providers.openWeather.status }));
  await sleep(1000);
}
const summary = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  scope: "eight-country-regional-representatives-batched-provider-snapshot",
  batch: batch.batch,
  batchSize: batch.regionCount,
  totalRegions: manifest.totalRegions,
  countryCounts: batch.countryCounts,
  providers: ["WeatherAPI", "OpenWeather"],
  results,
  totals: {
    regions: results.length,
    weatherApiSuccess: results.filter(x => x.providers.weatherApi.status === "success").length,
    openWeatherSuccess: results.filter(x => x.providers.openWeather.status === "success").length,
    openWeatherBlocked: results.filter(x => x.providers.openWeather.status === "blocked").length,
    failedRegions: results.filter(x => x.providers.weatherApi.status !== "success" || x.providers.openWeather.status !== "success").map(x => x.regionId)
  }
};
const dir = new URL(`../data/multi-source-course-forecasts/provider-probes/batches/batch-${String(batchNumber).padStart(2,"0")}/`, import.meta.url);
await fs.mkdir(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
await fs.writeFile(new URL("latest.json", dir), JSON.stringify(summary, null, 2) + "\n");
await fs.writeFile(new URL(`snapshot-${stamp}.json`, dir), JSON.stringify(summary, null, 2) + "\n");
console.log("BATCH_SUMMARY " + JSON.stringify(summary.totals));
if (summary.totals.weatherApiSuccess === 0) process.exitCode = 1;
