import fs from "node:fs/promises";
import { fetchCourseForecast } from "../assets/js/weather-api.js";
import { fetchCourseSeasonalForecast } from "../assets/js/long-range-api.js";
import { buildRegionalForecastSnapshot } from "../assets/js/forecast-snapshot-schema.js";

const countryOrder = ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"];
const retrievedAt = new Date().toISOString();
const branchDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(retrievedAt));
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
  fields.filter(key => Array.isArray(source?.[key])).map(key => [key, source[key]])
);
const fetchWithRetry = async (url, options = {}) => {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(60000) });
      if (response.ok) return response;
      const retryable = response.status === 429 || response.status >= 500;
      const body = await response.json().catch(() => ({}));
      lastError = new Error("HTTP " + response.status + " " + (body.reason || body.error || ""));
      if (!retryable) throw lastError;
      const retryAfter = Number(response.headers.get("retry-after"));
      await pause(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1500 * (attempt + 1));
    } catch (error) {
      lastError = error;
      if (attempt === 3 || /HTTP 4\\d\\d/.test(String(error))) break;
      await pause(1200 * (attempt + 1));
    }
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
    forecastStatus: "failed",
    seasonalStatus: "failed",
    status: "failed",
    scopeStatus: "included",
    errors: []
  };

  // Okinawa live verification was explicitly paused; retain its six regional
  // registry rows but do not call forecast or seasonal APIs for them.
  if (region.region === "沖繩" || String(region.id).startsWith("JP-OKI-")) {
    record.scopeStatus = "excluded-okinawa-live-validation";
    record.forecastStatus = "excluded-by-scope";
    record.seasonalStatus = "excluded-by-scope";
    record.status = "excluded-by-scope";
    records.push(record);
    continue;
  }

  try {
    if (!baseCourse || baseCourse.countryCode !== region.countryCode || baseCourse.subregionId !== region.id
      || !finite(coords?.latitude) || !finite(coords?.longitude) || !coords?.timezone) {
      throw new Error("Missing/mismatched representative course, coordinates, or IANA timezone");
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
      if (!result?.daily?.time?.length) {
        record.errors.push("Daily forecast returned no valid dates");
      } else {
        const normalized = buildRegionalForecastSnapshot({
          subregion: region.id,
          countryCode: region.countryCode,
          countryNameZh: region.countryNameZh,
          label: region.label || region.subregion || region.id,
          representativeCourseId: course.id,
          representativeCourseName: course.name,
          timezone: coords.timezone,
          representativePoint: { latitude: coords.latitude, longitude: coords.longitude },
          retrievedAt: result.fetchedAt || forecastResult.value.fetchedAt || retrievedAt,
          payload: { daily: result.daily, timezone: result.timezone }
        });
        if (normalized.forecast.validDates.length !== 16) {
          record.errors.push("Daily forecast returned " + normalized.forecast.validDates.length + " days; expected 16");
        }
        record.forecast = {
          ...normalized,
          providerGrid: {
            latitude: finite(result.latitude) ? result.latitude : null,
            longitude: finite(result.longitude) ? result.longitude : null,
            elevation: finite(result.elevation) ? result.elevation : null
          },
          fetchedAt: result.fetchedAt || forecastResult.value.fetchedAt,
          coordinateAudit: result.coordinateAudit || null
        };
        record.forecastStatus = normalized.forecast.validDates.length === 16 ? "complete" : "partial";
      }
    } else {
      record.errors.push("Daily forecast: " + String(forecastResult.reason?.message || forecastResult.reason));
    }

    if (seasonalResult.status === "fulfilled") {
      const result = seasonalResult.value;
      const weekly = pickFields(result.weekly, WEEKLY_FIELDS);
      const monthly = pickFields(result.monthly, MONTHLY_FIELDS);
      if (!weekly.time?.length || !monthly.time?.length) {
        record.errors.push("Seasonal API must provide both weekly (D17-D45) and monthly (D46-D90) valid-time periods");
      } else {
        record.seasonal = {
          provider: result.provider,
          model: result.model,
          fetchedAt: result.fetchedAt,
          timezone: result.timezone,
          weeklyUnits: result.weeklyUnits || null,
          monthlyUnits: result.monthlyUnits || null,
          quality: result.seasonalQuality || null,
          weekly,
          monthly,
          semantics: "Weekly/monthly anomaly context only; not deterministic daily precipitation probabilities."
        };
        record.seasonalStatus = "complete";
      }
    } else {
      record.errors.push("Seasonal outlook: " + String(seasonalResult.reason?.message || seasonalResult.reason));
    }

    record.status = record.forecastStatus === "complete" && record.seasonalStatus === "complete"
      ? "complete" : record.forecastStatus === "complete" ? "daily-complete-seasonal-partial" : "partial";
  } catch (error) {
    record.errors.push(String(error?.message || error));
  }
  records.push(record);
  if ((index + 1) % 5 === 0) {
    console.log("Archived", index + 1, "/", regions.length, "regional points");
  }
  await pause(350);
}

const includedRecords = records.filter(row => row.scopeStatus === "included");
const excludedOkinawa = records.filter(row => row.scopeStatus === "excluded-okinawa-live-validation").length;
const dailyComplete = includedRecords.filter(row => row.forecastStatus === "complete").length;
const seasonalComplete = includedRecords.filter(row => row.seasonalStatus === "complete").length;
const fullyComplete = includedRecords.filter(row => row.status === "complete").length;
const failedDaily = includedRecords.filter(row => row.forecastStatus !== "complete");
const countrySummary = countryOrder.map(code => {
  const rows = records.filter(row => row.countryCode === code);
  return {
    countryCode: code,
    countryNameZh: rows[0]?.countryNameZh || code,
    expected: regions.filter(row => row.countryCode === code).length,
    excludedByScope: rows.filter(row => row.scopeStatus !== "included").length,
    liveValidationExpected: rows.filter(row => row.scopeStatus === "included").length,
    dailyComplete: rows.filter(row => row.forecastStatus === "complete").length,
    seasonalComplete: rows.filter(row => row.seasonalStatus === "complete").length
  };
});
const report = {
  schemaVersion: 2,
  archiveType: "asia-golf-climate-eight-country-daily-forecast-snapshot",
  runDateUtc: branchDate,
  generatedAt: retrievedAt,
  issueTime: null,
  issueTimeNote: "Provider model initialization time is not exposed by the current API response; generatedAt/retrievedAt must not be relabelled as issueTime.",
  scope: { countries: countryOrder, countryCount: 8, subregionCount: regions.length, liveValidationSubregions: includedRecords.length, excludedOkinawaSubregions: excludedOkinawa },
  method: "One representative climate point per subregion. Store raw D01-D16 daily forecasts and weekly/monthly seasonal valid-time signals. Snow fields are requested and retained only for Japan and South Korea. No hourly payloads, no imputation, and no daily rain probability is derived from seasonal anomalies.",
  counts: { dailyComplete, seasonalComplete, fullyComplete, partial: includedRecords.filter(row => row.status !== "complete").length, excludedByScope: excludedOkinawa, total: records.length },
  allDailyForecastsComplete: dailyComplete === includedRecords.length,
  allSeasonalSignalsComplete: seasonalComplete === includedRecords.length,
  allRegionsComplete: fullyComplete === includedRecords.length,
  countrySummary,
  errors: failedDaily.map(row => ({ subregionId: row.subregionId, countryCode: row.countryCode, errors: row.errors })),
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
  allDailyForecastsComplete: report.allDailyForecastsComplete,
  allSeasonalSignalsComplete: report.allSeasonalSignalsComplete,
  countrySummary
}, null, 2));
if (records.length !== 80 || excludedOkinawa !== 6 || dailyComplete !== includedRecords.length) process.exitCode = 1;
