import fs from "node:fs/promises";
import { fetchCourseForecast } from "../assets/js/weather-api.js";
import { fetchCourseSeasonalForecast } from "../assets/js/long-range-api.js";

const root = new URL("../", import.meta.url);
const branchDate = new Date().toISOString().slice(0, 10);
const countryOrder = ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"];
const DAILY_FIELDS = [
  "time", "weather_code", "precipitation_sum", "precipitation_probability_max",
  "temperature_2m_min", "temperature_2m_max", "apparent_temperature_min",
  "apparent_temperature_max", "snowfall_sum", "snow_depth_mean"
];
const WEEKLY_FIELDS = [
  "time", "precipitation_mean", "precipitation_anomaly", "precipitation_efi",
  "precipitation_anomaly_gt0", "precipitation_anomaly_gt10",
  "precipitation_anomaly_gt20", "temperature_2m_anomaly"
];
const MONTHLY_FIELDS = [
  "time", "precipitation_mean", "precipitation_anomaly",
  "temperature_2m_anomaly", "cloud_cover_anomaly", "sunshine_duration_anomaly"
];
const finite = value => typeof value === "number" && Number.isFinite(value);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const localDate = timezone => new Intl.DateTimeFormat("en-CA", {
  timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit"
}).format(new Date());
const pickFields = (source, fields) => Object.fromEntries(
  fields.filter(key => key === "time" ? Array.isArray(source?.[key]) : Array.isArray(source?.[key]))
    .map(key => [key, source[key]])
);
const fetchWithRetry = async (url, options = {}) => {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(45000) });
      if (response.ok) return response;
      if (response.status !== 429 && response.status < 500) {
        throw new Error("HTTP " + response.status);
      }
      lastError = new Error("HTTP " + response.status);
    } catch (error) {
      lastError = error;
    }
    if (attempt < 2) await pause(1200 * (attempt + 1));
  }
  throw lastError || new Error("Upstream request failed");
};

const [countries, courses, registry] = await Promise.all([
  fs.readFile(new URL("../config/global/countries.json", import.meta.url), "utf8").then(JSON.parse),
  fs.readFile(new URL("../config/global/courses.json", import.meta.url), "utf8").then(JSON.parse),
  fs.readFile(new URL("../config/global/weather-subregions.json", import.meta.url), "utf8").then(JSON.parse)
]);
const courseById = new Map(courses.map(course => [course.id, course]));
const regions = registry.countries.flatMap(country =>
  (country.subregions || []).map(subregion => ({ ...subregion, countryCode: country.countryCode, countryNameZh: country.countryNameZh }))
).sort((a, b) => countryOrder.indexOf(a.countryCode) - countryOrder.indexOf(b.countryCode)
  || a.id.localeCompare(b.id));

if (countries.length !== 8 || regions.length !== 80) {
  throw new Error("Expected exactly eight countries and 80 regional representative points");
}

const records = [];
for (let index = 0; index < regions.length; index++) {
  const region = regions[index];
  const baseCourse = courseById.get(region.representativeCourseId);
  const coords = region.candidateCoordinates;
  const record = {
    countryCode: region.countryCode,
    countryNameZh: region.countryNameZh,
    subregionId: region.id,
    subregionName: region.label || region.subregion || region.id,
    representativeCourseId: region.representativeCourseId || null,
    timezone: coords?.timezone || baseCourse?.timezone || null,
    localDate: coords?.timezone ? localDate(coords.timezone) : null,
    forecast: null,
    seasonal: null,
    status: "failed",
    errors: []
  };

  try {
    if (!baseCourse || !finite(coords?.latitude) || !finite(coords?.longitude) || !coords?.timezone) {
      throw new Error("Missing representative course, coordinates, or IANA timezone");
    }
    const course = {
      ...baseCourse,
      latitude: coords.latitude,
      longitude: coords.longitude,
      timezone: coords.timezone,
      regionalClimate: {
        subregionId: region.id,
        representativePoint: { latitude: coords.latitude, longitude: coords.longitude },
        timezone: coords.timezone
      }
    };

    const [forecastResult, seasonalResult] = await Promise.allSettled([
      fetchCourseForecast([course], fetchWithRetry),
      fetchCourseSeasonalForecast(course, fetchWithRetry)
    ]);

    if (forecastResult.status === "fulfilled") {
      const result = forecastResult.value.courses?.[0];
      const daily = result?.daily;
      if (!Array.isArray(daily?.time) || daily.time.length < 1) {
        record.errors.push("Daily forecast returned no valid dates");
      } else {
        const dailyData = pickFields(daily, DAILY_FIELDS);
        const required = ["precipitation_sum", "precipitation_probability_max", "temperature_2m_min", "temperature_2m_max"];
        const hasRequiredFields = required.every(key => Array.isArray(dailyData[key]) && dailyData[key].length === dailyData.time.length);
        if (!hasRequiredFields) record.errors.push("One or more required daily forecast fields are incomplete");
        record.forecast = {
          provider: forecastResult.value.provider,
          fetchedAt: result.fetchedAt,
          model: result.model || null,
          timezone: result.timezone,
          latitude: result.latitude,
          longitude: result.longitude,
          elevation: result.elevation ?? null,
          units: {
            precipitation: "mm",
            temperature: "°C",
            snowfall: "cm",
            snowDepth: "m"
          },
          daily: dailyData,
          snowfallRequested: region.countryCode === "JP" || region.countryCode === "KR"
        };
      }
    } else {
      record.errors.push("Daily forecast: " + String(forecastResult.reason?.message || forecastResult.reason));
    }

    if (seasonalResult.status === "fulfilled") {
      const result = seasonalResult.value;
      record.seasonal = {
        provider: result.provider,
        model: result.model,
        fetchedAt: result.fetchedAt,
        timezone: result.timezone,
        weeklyUnits: result.weeklyUnits || null,
        monthlyUnits: result.monthlyUnits || null,
        quality: result.seasonalQuality || null,
        weekly: pickFields(result.weekly, WEEKLY_FIELDS),
        monthly: pickFields(result.monthly, MONTHLY_FIELDS)
      };
      if (!record.seasonal.weekly?.time?.length && !record.seasonal.monthly?.time?.length) {
        record.errors.push("Seasonal API returned no weekly or monthly valid-time periods");
      }
    } else {
      record.errors.push("Seasonal outlook: " + String(seasonalResult.reason?.message || seasonalResult.reason));
    }

    record.status = record.forecast && record.seasonal && record.errors.length === 0 ? "complete" : "partial";
  } catch (error) {
    record.errors.push(String(error?.message || error));
  }
  records.push(record);
  if ((index + 1) % 5 === 0) {
    console.log("Archived", index + 1, "/", regions.length, "regional points");
  }
  await pause(350);
}

const complete = records.filter(row => row.status === "complete").length;
const partial = records.filter(row => row.status === "partial").length;
const failed = records.filter(row => row.status === "failed").length;
const report = {
  schemaVersion: 1,
  archiveType: "asia-golf-climate-eight-country-daily-forecast-snapshot",
  runDateUtc: branchDate,
  generatedAt: new Date().toISOString(),
  scope: { countries: countryOrder, countryCount: 8, subregionCount: regions.length },
  method: "One representative climate point per subregion. Store raw D01-D16 daily forecasts and weekly/monthly seasonal valid-time signals. No hourly payloads, no imputation, and no forecast probabilities are derived from seasonal anomalies.",
  counts: { complete, partial, failed, total: records.length },
  allRegionsComplete: complete === 80,
  records
};

const outputDir = new URL("../data/eight-country-forecast-snapshots/", import.meta.url);
await fs.mkdir(outputDir, { recursive: true });
const outputFile = new URL(branchDate + ".json", outputDir);
await fs.writeFile(outputFile, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({
  output: "data/eight-country-forecast-snapshots/" + branchDate + ".json",
  generatedAt: report.generatedAt,
  counts: report.counts,
  allRegionsComplete: report.allRegionsComplete
}, null, 2));
if (records.length !== 80 || complete + partial + failed !== 80) process.exitCode = 1;
