import fs from "node:fs/promises";

const ROOT = new URL("../", import.meta.url);
const courses = JSON.parse(await fs.readFile(new URL("config/global/courses.json", ROOT), "utf8"));
const countryOrder = ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"];
const representatives = courses.filter(c =>
  c.regionalRepresentative === true &&
  Number.isFinite(c.latitude) &&
  Number.isFinite(c.longitude) &&
  countryOrder.includes(c.countryCode)
);
const byCountry = new Map();
for (const course of representatives) if (!byCountry.has(course.countryCode)) byCountry.set(course.countryCode, course);
const selected = countryOrder.map(code => byCountry.get(code)).filter(Boolean);
if (selected.length !== 8) throw new Error("Expected one regional representative for each of 8 countries; found " + selected.length);

const weatherApiKey = process.env.WEATHERAPI_KEY;
const openWeatherKey = process.env.OPENWEATHER_API;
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
    const status = response.status;
    const body = (await response.text()).slice(0, 240);
    if (status !== 429 && status < 500) throw new Error(label + ": HTTP " + status + " " + body);
    if (attempt === 2) throw new Error(label + ": HTTP " + status + " " + body);
    await sleep(3000 * (attempt + 1));
  }
  throw new Error(label + ": retries exhausted");
}
function localDateFromEpoch(seconds, timezoneOffsetSeconds = 0) {
  return new Date((seconds + timezoneOffsetSeconds) * 1000).toISOString().slice(0, 10);
}
function localDateTimeFromEpoch(seconds, timezoneOffsetSeconds = 0) {
  return new Date((seconds + timezoneOffsetSeconds) * 1000).toISOString().slice(0, 16).replace("T", " ");
}
async function fetchWeatherApi(course) {
  const url = new URL("https://api.weatherapi.com/v1/forecast.json");
  url.searchParams.set("key", weatherApiKey);
  url.searchParams.set("q", course.latitude + "," + course.longitude);
  url.searchParams.set("days", "14");
  url.searchParams.set("aqi", "no");
  url.searchParams.set("alerts", "no");
  const data = await requestJson(url, "WeatherAPI " + course.countryCode);
  const daily = (data.forecast?.forecastday || []).map(row => ({
    date: row.date,
    precipitationMm: finite(row.day?.totalprecip_mm) ? row.day.totalprecip_mm : null,
    precipitationProbabilityPct: finite(row.day?.daily_chance_of_rain) ? row.day.daily_chance_of_rain : null,
    temperatureMinC: finite(row.day?.mintemp_c) ? row.day.mintemp_c : null,
    temperatureMaxC: finite(row.day?.maxtemp_c) ? row.day.maxtemp_c : null,
    condition: row.day?.condition?.text || null
  }));
  const hourly = (data.forecast?.forecastday || []).flatMap(day =>
    (day.hour || []).map(row => ({
      time: row.time,
      precipitationMm: finite(row.precip_mm) ? row.precip_mm : null,
      precipitationProbabilityPct: finite(row.chance_of_rain) ? row.chance_of_rain : null,
      temperatureC: finite(row.temp_c) ? row.temp_c : null,
      feelsLikeC: finite(row.feelslike_c) ? row.feelslike_c : null,
      condition: row.condition?.text || null
    }))
  );
  return {
    provider: "WeatherAPI",
    retrievedAt: new Date().toISOString(),
    timezone: data.location?.tz_id || course.timezone,
    requestedDays: 14,
    returnedDays: daily.length,
    daily,
    hourly
  };
}
async function fetchOpenWeather(course) {
  async function fetchTimeline(step, targetCount, maxPages) {
    let nextUrl = new URL("https://api.openweathermap.org/data/4.0/onecall/timeline/" + step);
    nextUrl.searchParams.set("lat", String(course.latitude));
    nextUrl.searchParams.set("lon", String(course.longitude));
    nextUrl.searchParams.set("appid", openWeatherKey);
    nextUrl.searchParams.set("units", "metric");
    nextUrl.searchParams.set("cnt", String(step === "1day" ? 10 : 20));
    const rows = [];
    let timezone = course.timezone;
    let offset = 0;
    let pages = 0;
    while (nextUrl && rows.length < targetCount && pages < maxPages) {
      const data = await requestJson(nextUrl, "OpenWeather One Call 4.0 " + step + " " + course.countryCode);
      timezone = data.timezone || timezone;
      offset = finite(data.timezone_offset) ? data.timezone_offset : offset;
      rows.push(...(data.data || []));
      pages++;
      nextUrl = data.next ? new URL(data.next) : null;
      if (nextUrl) nextUrl.searchParams.set("appid", openWeatherKey);
      await sleep(350);
    }
    return { rows: rows.slice(0, targetCount), timezone, offset, pages };
  }
  const dailyResult = await fetchTimeline("1day", 16, 3);
  const hourlyResult = await fetchTimeline("1h", 48, 4);
  const daily = dailyResult.rows.map(row => ({
    date: localDateFromEpoch(row.dt, dailyResult.offset),
    precipitationMm: finite(row.rain) ? row.rain : null,
    precipitationProbabilityPct: finite(row.pop) ? row.pop * 100 : null,
    temperatureMinC: finite(row.temp?.min) ? row.temp.min : null,
    temperatureMaxC: finite(row.temp?.max) ? row.temp.max : null,
    condition: row.weather?.[0]?.description || null
  }));
  const hourly = hourlyResult.rows.map(row => ({
    time: localDateTimeFromEpoch(row.dt, hourlyResult.offset),
    precipitationMm: finite(row.rain?.["1h"]) ? row.rain["1h"] : null,
    precipitationProbabilityPct: finite(row.pop) ? row.pop * 100 : null,
    temperatureC: finite(row.temp) ? row.temp : null,
    feelsLikeC: finite(row.feels_like) ? row.feels_like : null,
    condition: row.weather?.[0]?.description || null
  }));
  return {
    provider: "OpenWeather One Call 4.0",
    retrievedAt: new Date().toISOString(),
    timezone: dailyResult.timezone || hourlyResult.timezone,
    dailyCoverageDays: daily.length,
    dailyPages: dailyResult.pages,
    hourlyCoverageHours: hourly.length,
    hourlyPages: hourlyResult.pages,
    daily,
    hourly
  };
}

const results = [];
for (const course of selected) {
  const item = {
    countryCode: course.countryCode,
    subregionId: course.subregionId,
    representativeCourseId: course.id,
    providers: {}
  };
  try {
    item.providers.weatherApi = { status: "success", data: await fetchWeatherApi(course) };
  } catch (error) {
    item.providers.weatherApi = { status: "error", error: error.message };
  }
  await sleep(1200);
  if (!openWeatherKey) {
    item.providers.openWeather = { status: "blocked", error: "OPENWEATHER_API secret is missing in this repository" };
  } else {
    try {
      item.providers.openWeather = { status: "success", data: await fetchOpenWeather(course) };
    } catch (error) {
      item.providers.openWeather = { status: "error", error: error.message };
    }
  }
  results.push(item);
  console.log(JSON.stringify({
    countryCode: item.countryCode,
    weatherApi: item.providers.weatherApi.status === "success"
      ? { status: "success", daily: item.providers.weatherApi.data.daily.length, hourly: item.providers.weatherApi.data.hourly.length }
      : item.providers.weatherApi,
    openWeather: item.providers.openWeather.status === "success"
      ? { status: "success", daily: item.providers.openWeather.data.daily.length, hourly: item.providers.openWeather.data.hourly.length }
      : item.providers.openWeather
  }));
  await sleep(1200);
}

const summary = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  scope: "8-country-one-region-per-country-provider-access-probe",
  requestedWeatherApiDays: 14,
  results,
  totals: {
    regions: results.length,
    weatherApiSuccess: results.filter(x => x.providers.weatherApi.status === "success").length,
    openWeatherSuccess: results.filter(x => x.providers.openWeather.status === "success").length,
    openWeatherBlocked: results.filter(x => x.providers.openWeather.status === "blocked").length,
    weatherApiDailyRows: results.reduce((n, x) => n + (x.providers.weatherApi.data?.daily.length || 0), 0),
    weatherApiHourlyRows: results.reduce((n, x) => n + (x.providers.weatherApi.data?.hourly.length || 0), 0),
    openWeatherDailyRows: results.reduce((n, x) => n + (x.providers.openWeather.data?.daily.length || 0), 0),
    openWeatherHourlyRows: results.reduce((n, x) => n + (x.providers.openWeather.data?.hourly.length || 0), 0)
  }
};
const outputDir = new URL("../data/multi-source-course-forecasts/provider-probes/", import.meta.url);
await fs.mkdir(outputDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
await fs.writeFile(new URL("latest.json", outputDir), JSON.stringify(summary, null, 2) + "\n");
await fs.writeFile(new URL("probe-" + stamp + ".json", outputDir), JSON.stringify(summary, null, 2) + "\n");
console.log("FINAL " + JSON.stringify(summary.totals));
if (!summary.totals.weatherApiSuccess && !summary.totals.openWeatherSuccess) process.exitCode = 1;
