#!/usr/bin/env node
import fs from "node:fs/promises";
const ROOT = new URL("../", import.meta.url);
const registry = JSON.parse(await fs.readFile(new URL("config/global/weather-subregions.json", ROOT), "utf8"));
const ENDPOINT = "https://seasonal-api.open-meteo.com/v1/seasonal";
const COUNTRIES = ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"];
const WEEKLY = ["temperature_2m_anomaly", "temperature_max6h_2m_anomaly", "temperature_min6h_2m_anomaly"];
const MONTHLY = ["temperature_2m_anomaly", "temperature_max24h_2m_anomaly", "temperature_min24h_2m_anomaly"];
const finite = Number.isFinite;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function localDate(timezone) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function lead(date, today) {
  return Math.round((Date.parse(date + "T12:00:00Z") - Date.parse(today + "T12:00:00Z")) / 86400000) + 1;
}
async function requestJson(url) {
  let lastError;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const response = await fetch(url);
      if (response.status === 429 || response.status >= 500) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : Math.min(30000, 3000 * (attempt + 1));
        lastError = new Error("Seasonal API HTTP " + response.status);
        if (attempt < 5) { await sleep(wait); continue; }
        throw lastError;
      }
      if (!response.ok) throw new Error("Seasonal API HTTP " + response.status);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt < 5 && !String(error).includes("HTTP 4")) await sleep(Math.min(30000, 3000 * (attempt + 1)));
      else if (attempt < 5) throw error;
    }
  }
  throw lastError || new Error("Seasonal API request failed");
}
async function probe(region) {
  const p = region.candidateCoordinates, timezone = p?.timezone;
  const today = localDate(timezone);
  const params = new URLSearchParams({
    latitude: String(p.latitude), longitude: String(p.longitude),
    weekly: WEEKLY.join(","), monthly: MONTHLY.join(","),
    forecast_days: "100", models: "ecmwf_seasonal_seamless", timezone,
    temperature_unit: "celsius"
  });
  const payload = await requestJson(ENDPOINT + "?" + params);
  const weekly = payload.weekly || {}, monthly = payload.monthly || {};
  const weeklyDates = (weekly.time || []).map(String);
  const monthlyDates = (monthly.time || []).map(String);
  const weeklyRelevant = weeklyDates.map((date, i) => ({ date, lead: lead(date, today), index: i })).filter(x => x.lead >= 17 && x.lead <= 45);
  const monthlyRelevant = monthlyDates.map((date, i) => ({ date, index: i })).filter(x => {
    const start = x.date.slice(0, 7) + "-01";
    const end = new Date(Date.parse(start + "T12:00:00Z"));
    end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0);
    const last = end.toISOString().slice(0, 10);
    const d17 = new Date(today + "T12:00:00Z"); d17.setUTCDate(d17.getUTCDate() + 45);
    const d90 = new Date(today + "T12:00:00Z"); d90.setUTCDate(d90.getUTCDate() + 89);
    const startForecast = d17.toISOString().slice(0, 10), endForecast = d90.toISOString().slice(0, 10);
    return last >= startForecast && start <= endForecast;
  });
  function summarize(section, vars, relevant) {
    const result = {};
    for (const variable of vars) {
      const values = relevant.map(x => section[variable]?.[x.index]);
      result[variable] = {
        available: values.length > 0 && values.every(finite),
        count: values.filter(finite).length,
        expected: relevant.length,
        values: values.map((value, i) => ({ date: relevant[i].date, value: finite(value) ? value : null }))
      };
    }
    return result;
  }
  return {
    countryCode: region.countryCode, subregionId: region.id, today,
    weekly: { dates: weeklyRelevant.map(x => x.date), fields: summarize(weekly, WEEKLY, weeklyRelevant) },
    monthly: { dates: monthlyRelevant.map(x => x.date), fields: summarize(monthly, MONTHLY, monthlyRelevant) }
  };
}
const all = registry.countries.flatMap(country => (country.subregions || []).map(region => ({ ...region, countryCode: country.countryCode })));
const results = [], failures = [];
for (const code of COUNTRIES) {
  const region = all.find(item => item.countryCode === code && item.regionalClimateEligible !== false);
  try { results.push(await probe(region)); }
  catch (error) { failures.push({ countryCode: code, subregionId: region?.id, error: String(error) }); }
  await sleep(2500);
}
const report = {
  schemaVersion: 1, generatedAt: new Date().toISOString(),
  purpose: "Read-only API field availability probe for separate daily-high and daily-low seasonal anomalies",
  expectedRegions: 8, successfulRegions: results.length, failedRegions: failures.length,
  weeklyVariables: WEEKLY, monthlyVariables: MONTHLY, failures, regions: results
};
await fs.mkdir("artifacts", { recursive: true });
await fs.writeFile("artifacts/seasonal-extrema-anomaly-pilot.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  expectedRegions: 8, successfulRegions: results.length, failedRegions: failures.length, failures,
  regions: results.map(r => ({
    countryCode: r.countryCode, subregionId: r.subregionId,
    weekly: Object.fromEntries(Object.entries(r.weekly.fields).map(([k,v]) => [k, {available:v.available,count:v.count,expected:v.expected}])),
    monthly: Object.fromEntries(Object.entries(r.monthly.fields).map(([k,v]) => [k, {available:v.available,count:v.count,expected:v.expected}]))
  }))
}, null, 2));
if (failures.length) process.exitCode = 1;
