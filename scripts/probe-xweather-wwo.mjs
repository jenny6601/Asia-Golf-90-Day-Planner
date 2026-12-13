import fs from "node:fs/promises";

const ROOT = new URL("../", import.meta.url);
const courses = JSON.parse(await fs.readFile(new URL("config/global/courses.json", ROOT), "utf8"));
const countryOrder = ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"];
const representatives = courses.filter(c => c.regionalRepresentative === true &&
  Number.isFinite(c.latitude) && Number.isFinite(c.longitude) && countryOrder.includes(c.countryCode));
const byCountry = new Map();
for (const course of representatives) if (!byCountry.has(course.countryCode)) byCountry.set(course.countryCode, course);
const selected = countryOrder.map(code => byCountry.get(code)).filter(Boolean);
if (selected.length !== 8) throw new Error("Expected one representative region for each of 8 countries; found " + selected.length);

const xweatherId = process.env.XWEATHER_CLIENT_ID;
const xweatherSecret = process.env.XWEATHER_CLIENT_SECRET;
const wwoKey = process.env.WORLD_WEATHER_ONLINE_API_KEY;
if (!xweatherId || !xweatherSecret || !wwoKey) throw new Error("One or more required API secrets are missing; values are never logged.");

const finite = v => typeof v === "number" && Number.isFinite(v);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function getJson(url, label) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let response;
    try { response = await fetch(url, { signal: AbortSignal.timeout(30000) }); }
    catch (error) {
      if (attempt === 2) throw new Error(label + " network error: " + error.message);
      await pause(1200 * (attempt + 1)); continue;
    }
    if (response.ok) return response.json();
    const body = (await response.text()).slice(0, 180);
    if (response.status < 500 && response.status !== 429) throw new Error(label + " HTTP " + response.status + ": " + body);
    if (attempt === 2) throw new Error(label + " HTTP " + response.status + ": " + body);
    await pause(2000 * (attempt + 1));
  }
  throw new Error(label + " retries exhausted");
}
function firstResponse(data, label) {
  if (data?.success !== true || !Array.isArray(data.response) || !data.response[0]) {
    throw new Error(label + " returned an unsuccessful or empty response");
  }
  return data.response[0];
}
async function fetchXweather(course) {
  const url = new URL("https://data.api.xweather.com/forecasts/" + course.latitude + "," + course.longitude);
  url.searchParams.set("client_id", xweatherId);
  url.searchParams.set("client_secret", xweatherSecret);
  url.searchParams.set("filter", "1hr");
  url.searchParams.set("limit", "168");
  url.searchParams.set("fields", "loc,place,profile.tz,periods.dateTimeISO,periods.tempC,periods.feelslikeC,periods.pop,periods.precipMM,periods.snowCM,periods.weather,periods.humidity");
  const data = await getJson(url, "Xweather " + course.countryCode);
  const record = firstResponse(data, "Xweather " + course.countryCode);
  const hourly = (record.periods || []).map(p => ({
    time: p.dateTimeISO || null,
    temperatureC: finite(p.tempC) ? p.tempC : null,
    feelsLikeC: finite(p.feelslikeC) ? p.feelslikeC : null,
    precipitationMm: finite(p.precipMM) ? p.precipMM : null,
    precipitationProbabilityPct: finite(p.pop) ? p.pop : null,
    snowfallCm: finite(p.snowCM) ? p.snowCM : null,
    humidityPct: finite(p.humidity) ? p.humidity : null,
    condition: p.weather || null
  }));
  return { provider: "Xweather Forecasts API", retrievedAt: new Date().toISOString(),
    timezone: course.timezone || record.profile?.tz || null,
    providerTimezone: record.profile?.tz || null,
    timezoneMismatch: Boolean(course.timezone && record.profile?.tz && course.timezone !== record.profile.tz),
    requestedResolution: "hourly",
    requestedPeriods: 168, returnedPeriods: hourly.length, hourly };
}
async function fetchWwo(course) {
  const url = new URL("https://api.worldweatheronline.com/premium/v1/weather.ashx");
  url.searchParams.set("key", wwoKey);
  url.searchParams.set("q", course.latitude + "," + course.longitude);
  // Five days keeps the probe within the provider's documented free-tier forecast horizon.
  url.searchParams.set("num_of_days", "5");
  url.searchParams.set("tp", "1");
  url.searchParams.set("format", "json");
  url.searchParams.set("cc", "no");
  url.searchParams.set("fx", "yes");
  url.searchParams.set("showlocaltime", "yes");
  const data = await getJson(url, "WWO " + course.countryCode);
  if (data?.data?.error?.length) throw new Error("WWO " + course.countryCode + " API error: " + data.data.error.map(e => e.msg).join("; "));
  const days = data?.data?.weather || [];
  const hourly = days.flatMap(day => (day.hourly || []).map(h => ({
    // Keep WWO's source-local wall-clock time explicit; attach the Xweather-verified IANA zone below.
    localTime: day.date + " " + String(h.time || "0").padStart(4, "0").slice(0,2) + ":00",
    time: null,
    temperatureC: h.tempC !== undefined && h.tempC !== null ? Number(h.tempC) : null,
    feelsLikeC: h.FeelsLikeC !== undefined && h.FeelsLikeC !== null ? Number(h.FeelsLikeC) : null,
    precipitationMm: h.precipMM !== undefined && h.precipMM !== null ? Number(h.precipMM) : null,
    precipitationProbabilityPct: h.chanceofrain !== undefined && h.chanceofrain !== null ? Number(h.chanceofrain) : null,
    snowfallChancePct: h.chanceofsnow !== undefined && h.chanceofsnow !== null ? Number(h.chanceofsnow) : null,
    humidityPct: h.humidity !== undefined && h.humidity !== null ? Number(h.humidity) : null,
    condition: h.weatherDesc?.[0]?.value || null
  })));
  const daily = days.map(d => ({ date: d.date,
    temperatureMinC: d.mintempC !== undefined ? Number(d.mintempC) : null,
    temperatureMaxC: d.maxtempC !== undefined ? Number(d.maxtempC) : null }));
  if (!days.length || !hourly.length) throw new Error("WWO " + course.countryCode + " returned no forecast rows");
  return { provider: "World Weather Online Local Weather API", retrievedAt: new Date().toISOString(),
    requestedDays: 5, returnedDays: days.length, requestedResolution: "hourly",
    returnedPeriods: hourly.length, timezone: course.timezone || null, daily, hourly };
}

const results = [];
for (const course of selected) {
  const item = { countryCode: course.countryCode, subregionId: course.subregionId,
    representativeCourseId: course.id, providers: {} };
  try { item.providers.xweather = { status: "success", data: await fetchXweather(course) }; }
  catch (e) { item.providers.xweather = { status: "error", error: e.message }; }
  await pause(900);
  try {
    const wwo = await fetchWwo(course);
    const verifiedZone = course.timezone || null;
    wwo.timezone = verifiedZone;
    wwo.timezoneSource = "global-course-registry";
    if (verifiedZone) {
      wwo.hourly = wwo.hourly.map(row => ({ ...row, time: row.localTime + " [" + verifiedZone + "]" }));
    }
    item.providers.wwo = { status: "success", data: wwo };
  } catch (e) { item.providers.wwo = { status: "error", error: e.message }; }
  results.push(item);
  const summary = p => p.status === "success"
    ? { status: p.status, hourly: p.data.returnedPeriods, days: p.data.returnedDays ?? null }
    : { status: p.status, error: p.error };
  console.log(JSON.stringify({ countryCode: item.countryCode, xweather: summary(item.providers.xweather), wwo: summary(item.providers.wwo) }));
  await pause(900);
}
const totals = {
  regions: results.length,
  xweatherSuccess: results.filter(x => x.providers.xweather.status === "success").length,
  wwoSuccess: results.filter(x => x.providers.wwo.status === "success").length,
  xweatherHourlyRows: results.reduce((n,x)=>n+(x.providers.xweather.data?.hourly.length||0),0),
  wwoHourlyRows: results.reduce((n,x)=>n+(x.providers.wwo.data?.hourly.length||0),0)
};
const output = { schemaVersion: 1, generatedAt: new Date().toISOString(),
  scope: "eight-country-one-representative-per-country-Xweather-WWO-probe",
  notes: ["Xweather requested hourly periods; actual returned count is recorded without interpolation.",
    "WWO request is limited to five forecast days and one-hour intervals; no paid-tier horizon is assumed.",
    "This is an API access and schema probe, not a forecast-accuracy result."],
  results, totals };
const dir = new URL("../data/multi-source-course-forecasts/provider-probes/xweather-wwo/", import.meta.url);
await fs.mkdir(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
await fs.writeFile(new URL("latest.json", dir), JSON.stringify(output, null, 2) + "\n");
await fs.writeFile(new URL("probe-" + stamp + ".json", dir), JSON.stringify(output, null, 2) + "\n");
console.log("FINAL " + JSON.stringify(totals));
if (!totals.xweatherSuccess && !totals.wwoSuccess) process.exitCode = 1;
