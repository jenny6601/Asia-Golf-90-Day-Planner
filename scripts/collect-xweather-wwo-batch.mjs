import fs from "node:fs/promises";
import { buildRegionBatches } from "./build-provider-region-batches.mjs";

const ROOT = new URL("../", import.meta.url);
const courses = JSON.parse(await fs.readFile(new URL("config/global/courses.json", ROOT), "utf8"));
const batchNumber = Number(process.env.PROVIDER_BATCH || process.argv[2] || 0);
if (!Number.isInteger(batchNumber) || batchNumber < 1 || batchNumber > 8) {
  throw new Error("Set PROVIDER_BATCH to a batch number from 1 to 8.");
}
const manifest = buildRegionBatches(courses, 10);
const batch = manifest.batches.find(item => item.batch === batchNumber);

const xweatherId = process.env.XWEATHER_ID || process.env.XWEATHER_CLIENT_ID || "";
const xweatherSecret = process.env.XWEATHER_SECRET || process.env.XWEATHER_CLIENT_SECRET || "";
const wwoKey = process.env.WORLD_WEATHER_ONLINE_SECRET_KEY || process.env.WORLD_WEATHER_ONLINE_API_KEY || process.env.WWO_API_KEY || "";

const finite = value => typeof value === "number" && Number.isFinite(value);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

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
    if (response.status !== 429 && response.status < 500) {
      throw new Error(label + ": HTTP " + response.status + " " + body);
    }
    if (attempt === 2) throw new Error(label + ": HTTP " + response.status + " " + body);
    await sleep(3000 * (attempt + 1));
  }
  throw new Error(label + ": retries exhausted");
}

async function fetchXweather(region) {
  const url = new URL(`https://data.api.xweather.com/forecasts/${region.latitude},${region.longitude}`);
  url.searchParams.set("client_id", xweatherId);
  url.searchParams.set("client_secret", xweatherSecret);
  url.searchParams.set("filter", "1hr");
  const data = await requestJson(url, "Xweather " + region.id);
  if (data.success === false) throw new Error("Xweather API returned success=false");
  const item = data.response?.[0];
  const hourly = (item?.periods || []).map(row => ({
    time: row.dateTimeISO || null,
    precipitationMm: finite(row.precipMM) ? row.precipMM : null,
    precipitationProbabilityPct: finite(row.pop) ? row.pop : null,
    temperatureC: finite(row.tempC) ? row.tempC : null,
    feelsLikeC: finite(row.feelslikeC) ? row.feelslikeC : null,
    snowCm: finite(row.snowCM) ? row.snowCM : null,
    condition: row.weatherPrimary || row.weather || null,
    isDay: typeof row.isDay === "boolean" ? row.isDay : null
  })).filter(row => row.time);
  return {
    provider: "Xweather",
    retrievedAt: new Date().toISOString(),
    timezone: item?.profile?.tz || region.timezone || null,
    interval: item?.interval || "1hr",
    requestedDays: 15,
    returnedPeriods: hourly.length,
    hourly
  };
}

async function fetchWwo(region) {
  const url = new URL("https://api.worldweatheronline.com/premium/v1/weather.ashx");
  url.searchParams.set("key", wwoKey);
  url.searchParams.set("q", `${region.latitude},${region.longitude}`);
  url.searchParams.set("format", "json");
  url.searchParams.set("num_of_days", "14");
  url.searchParams.set("tp", "1");
  url.searchParams.set("aqi", "no");
  url.searchParams.set("alerts", "no");
  const data = await requestJson(url, "World Weather Online " + region.id);
  if (data.data?.error?.length) throw new Error("WWO API: " + data.data.error.map(x => x.msg).join("; "));
  const weather = data.data?.weather || [];
  const dailySummary = weather.map(day => ({
    date: day.date || null,
    totalSnowCm: day.totalSnow_cm !== undefined && day.totalSnow_cm !== null
      ? Number(day.totalSnow_cm)
      : null,
    maxTemperatureC: day.maxtempC !== undefined && day.maxtempC !== null ? Number(day.maxtempC) : null,
    minTemperatureC: day.mintempC !== undefined && day.mintempC !== null ? Number(day.mintempC) : null
  }));
  const hourly = weather.flatMap(day => (day.hourly || []).map(row => ({
    time: day.date && row.time !== undefined
      ? day.date + "T" + String(row.time).padStart(4, "0").slice(0, 2) + ":00"
      : null,
    precipitationMm: row.precipMM !== undefined && row.precipMM !== null ? Number(row.precipMM) : null,
    precipitationProbabilityPct: row.chanceofrain !== undefined && row.chanceofrain !== null ? Number(row.chanceofrain) : null,
    temperatureC: row.tempC !== undefined && row.tempC !== null ? Number(row.tempC) : null,
    feelsLikeC: row.FeelsLikeC !== undefined && row.FeelsLikeC !== null ? Number(row.FeelsLikeC) : null,
    snowCm: row.totalSnow_cm !== undefined && row.totalSnow_cm !== null ? Number(row.totalSnow_cm) : null,
    condition: row.weatherDesc?.[0]?.value || null
  })).filter(row => row.time));
  return {
    provider: "World Weather Online",
    retrievedAt: new Date().toISOString(),
    timezone: region.timezone || null,
    interval: "1hr",
    requestedDays: 14,
    returnedDays: weather.length,
    returnedPeriods: hourly.length,
    dailySummary,
    hourly
  };
}

const results = [];
for (const region of batch.regions) {
  const item = {
    countryCode: region.countryCode,
    subregionId: region.subregionId,
    regionId: region.id,
    representativeCourseId: region.representativeCourseId,
    coordinates: { latitude: region.latitude, longitude: region.longitude },
    timezone: region.timezone,
    providers: {}
  };
  if (!xweatherId || !xweatherSecret) {
    item.providers.xweather = { status: "blocked", error: "XWEATHER_ID / XWEATHER_SECRET credentials are not available to this workflow run" };
  } else {
    try { item.providers.xweather = { status: "success", data: await fetchXweather(region) }; }
    catch (error) { item.providers.xweather = { status: "error", error: error.message }; }
  }
  await sleep(750);
  if (!wwoKey) {
    item.providers.worldWeatherOnline = { status: "blocked", error: "WORLD_WEATHER_ONLINE_SECRET_KEY is not available to this workflow run" };
  } else {
    try { item.providers.worldWeatherOnline = { status: "success", data: await fetchWwo(region) }; }
    catch (error) { item.providers.worldWeatherOnline = { status: "error", error: error.message }; }
  }
  results.push(item);
  console.log(JSON.stringify({
    region: region.id,
    xweather: item.providers.xweather.status,
    worldWeatherOnline: item.providers.worldWeatherOnline.status,
    xweatherPeriods: item.providers.xweather.data?.returnedPeriods || 0,
    wwoPeriods: item.providers.worldWeatherOnline.data?.returnedPeriods || 0
  }));
  await sleep(750);
}

const summary = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  scope: "eight-country-80-region-xweather-wwo-hourly-probe",
  batch: batch.batch,
  batchSize: batch.regionCount,
  totalRegions: manifest.totalRegions,
  countryCounts: batch.countryCounts,
  providers: ["Xweather", "World Weather Online"],
  interval: "hourly",
  results,
  totals: {
    regions: results.length,
    xweatherSuccess: results.filter(x => x.providers.xweather.status === "success").length,
    worldWeatherOnlineSuccess: results.filter(x => x.providers.worldWeatherOnline.status === "success").length,
    xweatherBlocked: results.filter(x => x.providers.xweather.status === "blocked").length,
    worldWeatherOnlineBlocked: results.filter(x => x.providers.worldWeatherOnline.status === "blocked").length,
    failedRegions: results.filter(x => x.providers.xweather.status !== "success" || x.providers.worldWeatherOnline.status !== "success").map(x => x.regionId)
  },
  interpretation: "Raw hourly provider snapshots only. No accuracy claim or production fusion is made until forecasts are matched by valid local time and verified against observed weather."
};
const dir = new URL(`../data/multi-source-course-forecasts/provider-probes/six-source-expansion/batch-${String(batchNumber).padStart(2, "0")}/`, import.meta.url);
await fs.mkdir(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
await fs.writeFile(new URL("latest.json", dir), JSON.stringify(summary, null, 2) + "\n");
await fs.writeFile(new URL(`snapshot-${stamp}.json`, dir), JSON.stringify(summary, null, 2) + "\n");
console.log("BATCH_SUMMARY " + JSON.stringify(summary.totals));
if (summary.totals.xweatherSuccess === 0 && summary.totals.worldWeatherOnlineSuccess === 0) {
  console.error("Neither new provider returned usable data in this batch.");
  process.exitCode = 1;
}
