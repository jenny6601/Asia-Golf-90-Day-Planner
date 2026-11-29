#!/usr/bin/env node
/**
 * Read-only live coverage audit for the eight-country seasonal forecast engine.
 *
 * Samples one regional representative point per country, plus every Okinawa
 * subregion as a separate geography. It never changes App data or deployments.
 *
 * Run: node scripts/audit-seasonal-live-coverage.mjs
 * Optional: SEASONAL_AUDIT_TIMEOUT_MS=60000 node scripts/audit-seasonal-live-coverage.mjs
 */
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REGISTRY_PATH = path.join(ROOT, "config/global/weather-subregions.json");
const OUTPUT_PATH = path.join(ROOT, "data/audits/seasonal-live-coverage-latest.json");
const ENDPOINT = "https://seasonal-api.open-meteo.com/v1/seasonal";
const TIMEOUT_MS = Number(process.env.SEASONAL_AUDIT_TIMEOUT_MS || 45000);

const WEEKLY_FIELDS = [
  "precipitation_mean",
  "precipitation_anomaly",
  "precipitation_efi",
  "precipitation_anomaly_gt0",
  "temperature_2m_anomaly",
  "wind_speed_10m_mean"
];
const MONTHLY_FIELDS = [
  "precipitation_mean",
  "precipitation_anomaly",
  "temperature_2m_anomaly",
  "wind_speed_10m_mean",
  "cloud_cover_anomaly",
  "sunshine_duration_anomaly"
];

function localDate(timeZone, date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

function addDays(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function validIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function monthEnd(isoDate) {
  const [year, month] = isoDate.slice(0, 7).split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

function monthStartsInWindow(startDate, endDate) {
  const starts = [];
  let cursor = `${startDate.slice(0, 7)}-01`;
  while (cursor <= endDate) {
    if (monthEnd(cursor) >= startDate) starts.push(cursor);
    const [year, month] = cursor.slice(0, 7).split("-").map(Number);
    cursor = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  }
  return starts;
}

function sectionAudit(section, allowedFields, startDate, endDate, periodKind) {
  if (!section || !Array.isArray(section.time) || section.time.length === 0) {
    return { valid: false, reason: "missing-time-axis", periodCount: 0, expectedWindowPeriods: 0, fields: {} };
  }

  const times = section.time.map(value => String(value).slice(0, 10));
  const datesValid = times.every(validIsoDate);
  const sorted = times.every((value, index) => index === 0 || value > times[index - 1]);
  const cadenceValid = periodKind === "weekly"
    ? times.every((value, index) => index === 0 || value === addDays(times[index - 1], 7))
    : times.every((value, index) => index === 0 || value === monthStartsInWindow(times[index - 1], times[index]).slice(-1)[0]);
  if (!datesValid || !sorted || !cadenceValid) {
    return {
      valid: false,
      reason: "invalid-unsorted-or-gapped-time-axis",
      periodCount: 0,
      expectedWindowPeriods: 0,
      firstDate: times[0] || null,
      lastDate: times[times.length - 1] || null,
      fields: {}
    };
  }

  const overlapping = times.map((start, index) => {
    const end = periodKind === "weekly" ? addDays(start, 6) : monthEnd(start);
    return start <= endDate && end >= startDate ? index : -1;
  }).filter(index => index >= 0);
  const expectedDates = periodKind === "weekly"
    ? overlapping.map(index => times[index])
    : monthStartsInWindow(startDate, endDate);
  const fields = {};
  for (const key of allowedFields) {
    const values = section[key];
    const shapeValid = Array.isArray(values) && values.length === times.length;
    const numericCount = shapeValid
      ? values.filter(value => typeof value === "number" && Number.isFinite(value)).length
      : 0;
    const windowNumericCount = shapeValid
      ? overlapping.filter(index => typeof values[index] === "number" && Number.isFinite(values[index])).length
      : 0;
    fields[key] = {
      present: shapeValid,
      totalNumericValues: numericCount,
      windowNumericValues: windowNumericCount,
      windowPeriods: overlapping.length,
      windowCoverage: overlapping.length ? Number((windowNumericCount / overlapping.length).toFixed(3)) : 0
    };
  }

  const usableFields = Object.entries(fields)
    .filter(([, value]) => value.present && value.windowNumericValues > 0)
    .map(([key]) => key);

  return {
    valid: usableFields.length > 0,
    reason: usableFields.length ? null : "no-usable-numeric-signal-in-window",
    firstDate: times[0],
    lastDate: times[times.length - 1],
    periodDates: times,
    overlappingPeriodDates: overlapping.map(index => times[index]),
    expectedPeriodDates: expectedDates,
    totalPeriods: times.length,
    periodCount: overlapping.length,
    expectedWindowPeriods: expectedDates.length,
    usableFields,
    fields
  };
}

function chooseAuditPoints(registry) {
  const countries = registry?.countries;
  if (!Array.isArray(countries)) throw new Error("weather-subregions.json 缺少 countries array");

  const selected = [];
  for (const country of countries) {
    const candidates = (country.subregions || []).filter(region =>
      region.regionalClimateEligible !== false &&
      Number.isFinite(region.candidateCoordinates?.latitude) &&
      Number.isFinite(region.candidateCoordinates?.longitude) &&
      typeof region.candidateCoordinates?.timezone === "string"
    );

    if (country.countryCode === "JP") {
      const japanMainland = candidates.find(region => !region.id.startsWith("JP-OKI-"));
      if (japanMainland) selected.push(toPoint(country, japanMainland, "日本本州／北海道代表"));
      for (const region of candidates.filter(region => region.id.startsWith("JP-OKI-"))) {
        selected.push(toPoint(country, region, "沖繩獨立分區"));
      }
    } else {
      const region = candidates[0];
      if (region) selected.push(toPoint(country, region, "國家代表分區"));
    }
  }

  const countryCodes = new Set(selected.map(point => point.countryCode));
  const expected = ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"];
  const missing = expected.filter(code => !countryCodes.has(code));
  if (missing.length) throw new Error(`代表點不足，缺少國家：${missing.join(", ")}`);
  if (!selected.some(point => point.regionId.startsWith("JP-OKI-"))) {
    throw new Error("沖繩獨立分區代表點缺失");
  }
  return selected;
}

function toPoint(country, region, selectionRole) {
  const point = region.candidateCoordinates;
  return {
    countryCode: country.countryCode,
    countryName: country.countryNameZh || country.countryCode,
    regionId: region.id,
    regionLabel: region.label || region.subregion || region.id,
    selectionRole,
    latitude: point.latitude,
    longitude: point.longitude,
    timezone: point.timezone
  };
}

async function fetchPoint(point, today) {
  const start17 = addDays(today, 16);
  const end45 = addDays(today, 45);
  const start46 = addDays(today, 45);
  const end90 = addDays(today, 90);
  const params = new URLSearchParams({
    latitude: String(point.latitude),
    longitude: String(point.longitude),
    weekly: WEEKLY_FIELDS.join(","),
    monthly: MONTHLY_FIELDS.join(","),
    forecast_days: "120",
    timezone: point.timezone,
    temperature_unit: "celsius",
    wind_speed_unit: "ms",
    precipitation_unit: "mm",
    timeformat: "iso8601",
    models: "ecmwf_seasonal_seamless"
  });

  const url = `${ENDPOINT}?${params.toString()}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json();

  const weekly = sectionAudit(payload.weekly, WEEKLY_FIELDS, start17, end45, "weekly");
  const monthly = sectionAudit(payload.monthly, MONTHLY_FIELDS, start46, end90, "monthly");

  return {
    ...point,
    returnedCoordinates: {
      latitude: payload.latitude ?? null,
      longitude: payload.longitude ?? null,
      elevation: payload.elevation ?? null,
      timezone: payload.timezone ?? null
    },
    model: payload.model || "ecmwf_seasonal_seamless",
    fetchedAt: new Date().toISOString(),
    weeklyD17D45: weekly,
    monthlyD46D90: monthly,
    coverageStatus: weekly.periodCount >= 3 &&
      weekly.fields.precipitation_mean?.windowCoverage >= 0.8 &&
      weekly.fields.temperature_2m_anomaly?.windowCoverage >= 0.8 &&
      monthly.periodCount === monthly.expectedWindowPeriods &&
      monthly.expectedWindowPeriods >= 2 &&
      (monthly.fields.precipitation_mean?.windowCoverage === 1 ||
       monthly.fields.precipitation_anomaly?.windowCoverage === 1) &&
      monthly.fields.temperature_2m_anomaly?.windowCoverage === 1
      ? "usable-weekly-and-monthly-signals"
      : "partial-or-insufficient-seasonal-coverage"
  };
}

async function main() {
  const registry = JSON.parse(await readFile(REGISTRY_PATH, "utf8"));
  const points = chooseAuditPoints(registry);
  const todayByZone = new Map();
  const results = [];

  // Sequential requests avoid a burst against the public forecast endpoint.
  for (const point of points) {
    const today = todayByZone.get(point.timezone) || localDate(point.timezone);
    todayByZone.set(point.timezone, today);
    try {
      const result = await fetchPoint(point, today);
      results.push({ auditDate: today, status: "ok", ...result });
      console.log(`OK  ${point.regionId}: weekly=${result.weeklyD17D45.periodCount}, monthly=${result.monthlyD46D90.periodCount}, ${result.coverageStatus}`);
    } catch (error) {
      results.push({
        auditDate: today,
        status: "error",
        ...point,
        error: error instanceof Error ? error.message : String(error)
      });
      console.error(`ERR ${point.regionId}: ${error instanceof Error ? error.message : String(error)}`);
    }
    await new Promise(resolve => setTimeout(resolve, 700));
  }

  const summary = {
    schemaVersion: 1,
    auditType: "live-seasonal-api-coverage",
    provider: "Open-Meteo Seasonal Forecast API",
    model: "ECMWF seasonal seamless (EC46 + SEAS5)",
    createdAt: new Date().toISOString(),
    policy: {
      d17ToD45: "weekly EC46 signals; not deterministic daily rainfall forecasts",
      d46ToD90: "monthly SEAS5 signals; not deterministic daily rainfall forecasts",
      selection: "one regional representative point per country plus all Okinawa subregions",
      appModified: false,
      deploymentTriggered: false
    },
    expectedCountryCount: 8,
    sampledPointCount: points.length,
    successfulRequests: results.filter(result => result.status === "ok").length,
    failedRequests: results.filter(result => result.status === "error").length,
    usablePoints: results.filter(result => result.coverageStatus === "usable-weekly-and-monthly-signals").length,
    results
  };

  await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await writeFile(OUTPUT_PATH, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  console.log(`\nAudit report: ${path.relative(ROOT, OUTPUT_PATH)}`);
  console.log(`Summary: ${summary.successfulRequests}/${summary.sampledPointCount} requests; ${summary.usablePoints} points with both forecast windows usable.`);

  if (summary.failedRequests > 0 || summary.usablePoints !== summary.sampledPointCount) {
    process.exitCode = 1;
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
