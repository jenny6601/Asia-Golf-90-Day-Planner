#!/usr/bin/env node
import fs from "node:fs/promises";

const ROOT = new URL("../", import.meta.url);
const registry = JSON.parse(await fs.readFile(new URL("config/global/weather-subregions.json", ROOT), "utf8"));
const era5 = JSON.parse(await fs.readFile(new URL("public/data/long-range/era5-1991-2020-normals.json", ROOT), "utf8"));
const snowEra5 = JSON.parse(await fs.readFile(new URL("public/data/long-range/era5-1991-2020-snow-normals.json", ROOT), "utf8"));
const ENDPOINT = "https://seasonal-api.open-meteo.com/v1/seasonal";
const BASE_VARIABLES = ["temperature_2m_max", "temperature_2m_min", "precipitation_sum"];
const COUNTRIES = new Set(["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"]);
const finite = Number.isFinite;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const OUT = "artifacts/seas5-daily-ensemble-80-region";
function localDate(timezone) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit"
  }).format(new Date());
}
function dayOfYear(date) {
  const month = Number(date.slice(5, 7)), day = Number(date.slice(8, 10));
  return month === 2 && day === 29 ? 59.5
    : Math.floor((Date.UTC(2001, month - 1, day) - Date.UTC(2001, 0, 1)) / 86400000) + 1;
}
function weighted(rows, key, weightKey) {
  const valid = rows.filter(row => finite(row[key]));
  if (!valid.length) return null;
  let sum = 0, total = 0;
  for (const row of valid) {
    const raw = row[weightKey];
    const weight = finite(raw) && raw > 0 ? raw : 1;
    sum += row[key] * weight;
    total += weight;
  }
  return sum / total;
}
function historicalForDate(region, date, snowRegion) {
  const target = dayOfYear(date);
  const rows = region.daily.filter(row => {
    const delta = Math.abs(row.dayOfYear - target);
    return Math.min(delta, 365 - delta) <= 15;
  });
  const snowRows = snowRegion?.daily?.filter(row => {
    const delta = Math.abs(row.dayOfYear - target);
    return Math.min(delta, 365 - delta) <= 15;
  }) || [];
  return {
    rainMeanMm: weighted(rows, "rainMean", "sampleDays.rain"),
    rainFrequencyPct: weighted(rows, "rainFrequency", "sampleDays.rain"),
    highMeanC: weighted(rows, "highMean", "sampleDays.high"),
    lowMeanC: weighted(rows, "lowMean", "sampleDays.low"),
    sampleYears: Math.min(...rows.map(row => row.temperatureSampleYears).filter(finite)),
    rainSampleYears: Math.min(...rows.map(row => row.rainSampleYears).filter(finite)),
    snowfallDayFrequencyPct: snowRows.length ? weighted(snowRows, "snowfallDayFrequency", "sampleDays") : null
  };
}
function quantile(values, probability) {
  const sorted = values.filter(finite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const position = (sorted.length - 1) * probability;
  const lower = Math.floor(position), upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}
function summarize(values) {
  const valid = values.filter(finite);
  if (!valid.length) return { memberCount: 0, mean: null, median: null, p10: null, p90: null, min: null, max: null };
  return {
    memberCount: valid.length,
    mean: valid.reduce((sum, value) => sum + value, 0) / valid.length,
    median: quantile(valid, 0.5),
    p10: quantile(valid, 0.1),
    p90: quantile(valid, 0.9),
    min: Math.min(...valid),
    max: Math.max(...valid)
  };
}
function memberSeries(section, variable) {
  const candidates = Object.keys(section || {}).filter(key =>
    key === variable || new RegExp("^" + variable + "_member\\d{2}$").test(key)
  );
  return candidates.sort((a, b) => {
    if (a === variable) return -1;
    if (b === variable) return 1;
    const left = Number(a.match(/_member([0-9]{2})$/)?.[1] || 0);
    const right = Number(b.match(/_member([0-9]{2})$/)?.[1] || 0);
    return left - right;
  }).map(key => ({ key, values: section[key] })).filter(item => Array.isArray(item.values));
}
async function requestJson(url) {
  let lastError;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const response = await fetch(url);
      if (response.status === 429 || response.status >= 500) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const wait = Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000 : Math.min(30000, 3000 * (attempt + 1));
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
  const variables = [...BASE_VARIABLES, ...(region.countryCode === "JP" || region.countryCode === "KR" ? ["snowfall_sum"] : [])];
  const params = new URLSearchParams({
    latitude: String(point.latitude),
    longitude: String(point.longitude),
    daily: variables.join(","),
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
  const series = Object.fromEntries(variables.map(variable => [variable, memberSeries(daily, variable)]));
  const rows = dates.map((date, index) => {
    const lead = Math.round((Date.parse(date + "T12:00:00Z") - Date.parse(today + "T12:00:00Z")) / 86400000) + 1;
    if (lead < 46 || lead > 90) return null;
    const historical = historicalForDate(era5.regions?.[region.id], date, snowEra5.regions?.[region.id]);
    const fields = {};
    for (const variable of variables) {
      const values = series[variable].map(member => finite(member.values[index]) ? member.values[index] : null);
      fields[variable] = summarize(values);
      if (fields[variable].memberCount !== 51) {
        throw new Error(variable + " member coverage " + fields[variable].memberCount + "/51 on " + date);
      }
    }
    const high = fields.temperature_2m_max.mean;
    const low = fields.temperature_2m_min.mean;
    const rain = fields.precipitation_sum.mean;
    const comparison = {
      highAnomalyVsEra5C: finite(high) && finite(historical.highMeanC) ? high - historical.highMeanC : null,
      lowAnomalyVsEra5C: finite(low) && finite(historical.lowMeanC) ? low - historical.lowMeanC : null,
      rainDifferenceVsEra5Mm: finite(rain) && finite(historical.rainMeanMm) ? rain - historical.rainMeanMm : null,
      rainRatioVsEra5: finite(rain) && finite(historical.rainMeanMm) && historical.rainMeanMm > 0.05 ? rain / historical.rainMeanMm : null,
      snowfallMemberSignalPct: fields.snowfall_sum
        ? 100 * fields.snowfall_sum.mean /* overwritten below by explicit member count */ : null
    };
    if (fields.snowfall_sum) {
      const memberValues = series.snowfall_sum.map(member => member.values[index]).filter(finite);
      comparison.snowfallMemberSignalPct = 100 * memberValues.filter(value => value > 0).length / memberValues.length;
    }
    return { date, lead, historical, seas5: fields, comparison };
  }).filter(Boolean);
  if (rows.length !== 45 || rows.some((row, index) => row.lead !== index + 46)) {
    throw new Error("D46-D90 date coverage " + rows.length + "/45");
  }
  return {
    countryCode: region.countryCode,
    subregionId: region.id,
    today,
    model: "ECMWF SEAS5",
    provider: "Open-Meteo Seasonal Forecast API",
    variables,
    ensembleMembersPerVariable: 51,
    dailyRows: rows
  };
}
async function saveCheckpoint(results, failures, completed) {
  await fs.mkdir(OUT, { recursive: true });
  const batch = Math.ceil(completed / 10);
  await fs.writeFile(OUT + "/checkpoint-" + String(batch).padStart(2, "0") + ".json",
    JSON.stringify({ completedRegions: completed, successfulRegions: results.length, failures, regions: results.slice(-10) }, null, 2));
  await fs.writeFile(OUT + "/progress.json",
    JSON.stringify({ expectedRegions: 80, completedRegions: completed, successfulRegions: results.length, failedRegions: failures.length, failures }, null, 2));
}
if (era5.regionCount !== 80 || era5.referencePeriod !== "1991-2020") throw new Error("ERA5 80-region reference dataset mismatch");
if (snowEra5.regionCount !== 43 || snowEra5.referencePeriod !== "1991-2020") throw new Error("ERA5 JP/KR snowfall reference dataset mismatch");
const regions = registry.countries.flatMap(country =>
  (country.subregions || []).map(region => ({ ...region, countryCode: country.countryCode }))
);
if (regions.length !== 80 || regions.some(region => !COUNTRIES.has(region.countryCode))) {
  throw new Error("Expected exactly 80 regions across the eight configured countries");
}
const results = [], failures = [];
for (let index = 0; index < regions.length; index++) {
  const region = regions[index];
  try {
    results.push(await fetchRegion(region));
  } catch (error) {
    failures.push({ countryCode: region.countryCode, subregionId: region.id, error: String(error) });
  }
  const completed = index + 1;
  if (completed % 10 === 0 || completed === regions.length) {
    await saveCheckpoint(results, failures, completed);
    console.log(JSON.stringify({ completedRegions: completed, successfulRegions: results.length, failedRegions: failures.length }));
  }
  await sleep(2500);
}
const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  purpose: "Read-only live SEAS5 daily 51-member forecast audit; not a hindcast and not skill-calibrated",
  horizon: "D46-D90",
  expectedRegions: 80,
  successfulRegions: results.length,
  failedRegions: failures.length,
  dailyRowsExpected: 80 * 45,
  dailyRowsActual: results.reduce((sum, region) => sum + region.dailyRows.length, 0),
  failures,
  regions: results
};
await fs.writeFile(OUT + "/report.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  expectedRegions: 80,
  successfulRegions: report.successfulRegions,
  failedRegions: report.failedRegions,
  dailyRowsExpected: report.dailyRowsExpected,
  dailyRowsActual: report.dailyRowsActual,
  failures
}, null, 2));
if (failures.length || report.dailyRowsActual !== report.dailyRowsExpected) process.exitCode = 1;
