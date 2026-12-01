#!/usr/bin/env node
import fs from "node:fs/promises";

const ROOT = new URL("../", import.meta.url);
const registry = JSON.parse(await fs.readFile(new URL("config/global/weather-subregions.json", ROOT), "utf8"));
const ENDPOINT = "https://seasonal-api.open-meteo.com/v1/seasonal";
const VARIABLES = ["temperature_2m_max", "temperature_2m_min", "precipitation_sum", "snowfall_sum"];
const COUNTRIES = ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"];
const finite = Number.isFinite;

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
  const response = await fetch(ENDPOINT + "?" + params);
  if (!response.ok) throw new Error("Seasonal API HTTP " + response.status);
  const payload = await response.json();
  const dates = payload.daily?.time || [];
  if (!dates.length) throw new Error("No daily time axis");
  const leadRows = dates.map((date, index) => {
    const lead = Math.round((Date.parse(date + "T12:00:00Z") - Date.parse(today + "T12:00:00Z")) / 86400000) + 1;
    if (lead < 46 || lead > 90) return null;
    const fields = {};
    for (const variable of VARIABLES) {
      const value = payload.daily?.[variable];
      const shape = Array.isArray(value) && Array.isArray(value[0]) ? "member-matrix"
        : Array.isArray(value) ? "single-series" : typeof value;
      const members = shape === "member-matrix"
        ? value.map(row => finite(row?.[index]) ? row[index] : null)
        : shape === "single-series" ? [finite(value[index]) ? value[index] : null] : [];
      fields[variable] = {
        shape,
        memberCount: members.filter(finite).length,
        ...summarize(members)
      };
    }
    return { date, lead, fields };
  }).filter(Boolean);
  const shapeSummary = {};
  for (const variable of VARIABLES) {
    shapeSummary[variable] = {
      responseShape: leadRows[0]?.fields?.[variable]?.shape || "missing",
      minMembersPerDay: leadRows.length ? Math.min(...leadRows.map(x => x.fields[variable].count)) : 0,
      maxMembersPerDay: leadRows.length ? Math.max(...leadRows.map(x => x.fields[variable].count)) : 0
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
const results = await Promise.all(pilot.map(async region => {
  try { return await fetchRegion(region); }
  catch (error) { return { countryCode: region.countryCode, subregionId: region.id, error: String(error) }; }
}));
const failures = results.filter(x => x.error);
const successful = results.filter(x => !x.error);
const report = {
  schemaVersion: 1,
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
