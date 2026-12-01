#!/usr/bin/env node
import fs from "node:fs/promises";

const ROOT = new URL("../", import.meta.url);
const registry = JSON.parse(await fs.readFile(new URL("config/global/weather-subregions.json", ROOT), "utf8"));
const ENDPOINT = "https://seasonal-api.open-meteo.com/v1/seasonal";
const VARIABLES = ["temperature_2m_max", "temperature_2m_min", "precipitation_sum", "snowfall_sum"];
const COUNTRIES = ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"];
const finite = Number.isFinite;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function localDate(timezone) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit"
  }).format(new Date());
}
function quantile(values, p) {
  const sorted = values.filter(finite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const at = (sorted.length - 1) * p;
  const lo = Math.floor(at), hi = Math.ceil(at);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
}
function summarize(values) {
  const xs = values.filter(finite);
  if (!xs.length) return { count: 0, mean: null, median: null, p10: null, p90: null, min: null, max: null };
  return {
    count: xs.length,
    mean: xs.reduce((a, b) => a + b, 0) / xs.length,
    median: quantile(xs, 0.5),
    p10: quantile(xs, 0.1),
    p90: quantile(xs, 0.9),
    min: Math.min(...xs),
    max: Math.max(...xs)
  };
}
function memberSeries(section, variable) {
  const candidates = Object.keys(section || {}).filter(key =>
    key === variable || new RegExp("^" + variable + "_member\\d{2}$").test(key)
  );
  return candidates
    .sort((a, b) => {
      if (a === variable) return -1;
      if (b === variable) return 1;
      return Number(a.match(/_member(\\d{2})$/)?.[1]) - Number(b.match(/_member(\\d{2})$/)?.[1]);
    })
    .map(key => ({ key, values: section[key] }))
    .filter(item => Array.isArray(item.values));
}
async function requestJson(url) {
  let lastError;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const response = await fetch(url);
      if (response.status === 429 || response.status >= 500) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const wait = Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000
          : Math.min(30000, 3000 * (attempt + 1));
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
async function fetchRegion(region) {
  const point = region.candidateCoordinates;
  const timezone = point?.timezone;
  if (!region.id || !finite(point?.latitude) || !finite(point?.longitude) || !timezone) {
    throw new Error("Missing regional representative point: " + region.id);
  }
  const today = localDate(timezone);
  const params = new URLSearchParams({
    latitude: String(point.latitude),
    longitude: String(point.longitude),
    daily: VARIABLES.join(","),
    forecast_days: "100",
    models: "ecmwf_seas5",
    timezone,
    precipitation_unit: "mm",
    temperature_unit: "celsius"
  });
  const payload = await requestJson(ENDPOINT + "?" + params);
  const daily = payload.daily || {};
  const dates = daily.time || [];
  if (!dates.length) throw new Error("No daily time axis");
  const seriesByVariable = Object.fromEntries(VARIABLES.map(variable => [variable, memberSeries(daily, variable)]));
  const leadRows = dates.map((date, index) => {
    const lead = Math.round((Date.parse(date + "T12:00:00Z") - Date.parse(today + "T12:00:00Z")) / 86400000) + 1;
    if (lead < 46 || lead > 90) return null;
    const fields = {};
    for (const variable of VARIABLES) {
      const series = seriesByVariable[variable];
      const values = series.map(member => {
        if (Array.isArray(member.values[0])) return finite(member.values[0]?.[index]) ? member.values[0][index] : null;
        return finite(member.values[index]) ? member.values[index] : null;
      });
      fields[variable] = {
        memberCount: values.filter(finite).length,
        ...summarize(values)
      };
    }
    return { date, lead, fields };
  }).filter(Boolean);
  const shapeSummary = {};
  for (const variable of VARIABLES) {
    const counts = leadRows.map(row => row.fields[variable].count);
    shapeSummary[variable] = {
      responseSeriesCount: seriesByVariable[variable].length,
      firstMemberKey: seriesByVariable[variable][0]?.key || null,
      lastMemberKey: seriesByVariable[variable].at(-1)?.key || null,
      minMembersPerDay: counts.length ? Math.min(...counts) : 0,
      maxMembersPerDay: counts.length ? Math.max(...counts) : 0
    };
  }
  return {
    countryCode: region.countryCode,
    subregionId: region.id,
    today,
    model: "ECMWF SEAS5",
    provider: "Open-Meteo Seasonal Forecast API",
    requestedVariables: VARIABLES,
    dailyRowsD46D90: leadRows.length,
    dateCoverageComplete: leadRows.length === 45 && leadRows.every((x, i) => x.lead === i + 46),
    shapeSummary,
    dailyEnsembleSummary: leadRows
  };
}
const all = registry.countries.flatMap(country =>
  (country.subregions || []).map(region => ({ ...region, countryCode: country.countryCode }))
);
const pilot = COUNTRIES.map(code => {
  const region = all.find(item => item.countryCode === code && item.regionalClimateEligible !== false);
  if (!region) throw new Error("No eligible pilot region for " + code);
  return region;
});
const results = [];
for (const region of pilot) {
  try {
    results.push(await fetchRegion(region));
  } catch (error) {
    results.push({ countryCode: region.countryCode, subregionId: region.id, error: String(error) });
  }
  // Keep requests serial and give the public endpoint time to recover from throttling.
  await sleep(2500);
}
const failures = results.filter(x => x.error);
const successful = results.filter(x => !x.error);
const report = {
  schemaVersion: 2,
  generatedAt: new Date().toISOString(),
  purpose: "Read-only live SEAS5 daily ensemble-member availability pilot; not a hindcast",
  horizon: "D46-D90",
  expectedPilotRegions: 8,
  successfulRegions: successful.length,
  failedRegions: failures.length,
  failures,
  regions: successful
};
await fs.mkdir("artifacts", { recursive: true });
await fs.writeFile("artifacts/seas5-daily-ensemble-pilot.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  expectedPilotRegions: 8,
  successfulRegions: successful.length,
  failedRegions: failures.length,
  regions: successful.map(region => ({
    countryCode: region.countryCode,
    subregionId: region.subregionId,
    dailyRowsD46D90: region.dailyRowsD46D90,
    dateCoverageComplete: region.dateCoverageComplete,
    shapeSummary: region.shapeSummary
  })),
  failures
}, null, 2));
if (failures.length) process.exitCode = 1;
