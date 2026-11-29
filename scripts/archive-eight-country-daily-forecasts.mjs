import fs from "node:fs/promises";
import { fetchCourseForecast } from "../assets/js/weather-api.js";
import { fetchCourseSeasonalForecast, fetchCourseHistoricalWeekNormals } from "../assets/js/long-range-api.js";
import { buildDailyClimateOutlook } from "../assets/js/daily-climate-outlook.js";
import { buildEightCountrySnapshotRecord } from "../assets/js/eight-country-snapshot.js";
import { partitionLiveValidationSubregions } from "../assets/js/live-validation-scope.js";

const branchDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const countryOrder = ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"];
const addDays = (date, count) => new Date(Date.parse(date + "T12:00:00Z") + count * 86400000).toISOString().slice(0, 10);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const finite = value => typeof value === "number" && Number.isFinite(value);
const localDate = timezone => new Intl.DateTimeFormat("en-CA", {
  timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit"
}).format(new Date());

const fetchWithRetry = async (input, options = {}) => {
  const url = input instanceof URL ? input : new URL(String(input));
  if (url.protocol === "file:") {
    const bytes = await fs.readFile(url);
    return new Response(bytes, { status: 200, headers: { "content-type": "application/json" } });
  }
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(45000) });
      if (response.ok) return response;
      if (response.status !== 429 && response.status < 500) throw new Error("HTTP " + response.status);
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
  (country.subregions || []).map(subregion => ({
    ...subregion, countryCode: country.countryCode, countryNameZh: country.countryNameZh
  }))
).sort((a, b) => countryOrder.indexOf(a.countryCode) - countryOrder.indexOf(b.countryCode)
  || a.id.localeCompare(b.id));

if (countries.length !== 8 || regions.length !== 80) {
  throw new Error("Expected exactly eight countries and 80 regional representative points");
}

const records = [];
const referenceDates = [];
const { excluded: excludedOkinawaRegions } = partitionLiveValidationSubregions(regions);
const excludedOkinawaIds = new Set(excludedOkinawaRegions.map(region => region.id));
for (let index = 0; index < regions.length; index++) {
  const region = regions[index];
  if (excludedOkinawaIds.has(region.id)) {
    records.push({ countryCode: region.countryCode, subregionId: region.id,
      subregionName: region.label || region.subregion || region.id,
      scopeStatus: "excluded-okinawa-live-validation", status: "excluded",
      errors: [], snapshot: null });
    continue;
  }
  const baseCourse = courseById.get(region.representativeCourseId);
  const point = region.candidateCoordinates;
  const timezone = point?.timezone || baseCourse?.timezone || null;
  const asOfLocalDate = timezone ? localDate(timezone) : null;
  if (asOfLocalDate) referenceDates.push(asOfLocalDate);
  const resultRecord = {
    countryCode: region.countryCode, subregionId: region.id,
    subregionName: region.label || region.subregion || region.id,
    scopeStatus: "included", asOfLocalDate, status: "failed", errors: [], snapshot: null
  };
  try {
    if (!baseCourse || !finite(point?.latitude) || !finite(point?.longitude) || !timezone) {
      throw new Error("Missing representative course, coordinates, or IANA timezone");
    }
    const course = {
      ...baseCourse, latitude: point.latitude, longitude: point.longitude, timezone,
      regionalClimate: {
        subregionId: region.id,
        representativePoint: { latitude: point.latitude, longitude: point.longitude },
        timezone
      }
    };
    const outlookDates = Array.from({ length: 74 }, (_, i) => addDays(asOfLocalDate, 16 + i));
    const [forecastResult, seasonalResult, historyResult] = await Promise.allSettled([
      fetchCourseForecast([course], fetchWithRetry),
      fetchCourseSeasonalForecast(course, fetchWithRetry),
      fetchCourseHistoricalWeekNormals(course, outlookDates, fetchWithRetry)
    ]);
    if (forecastResult.status === "rejected") resultRecord.errors.push("Daily forecast: " + String(forecastResult.reason?.message || forecastResult.reason));
    if (seasonalResult.status === "rejected") resultRecord.errors.push("Seasonal outlook: " + String(seasonalResult.reason?.message || seasonalResult.reason));
    if (historyResult.status === "rejected") resultRecord.errors.push("ERA5 historical baseline: " + String(historyResult.reason?.message || historyResult.reason));

    if (forecastResult.status === "fulfilled" && seasonalResult.status === "fulfilled" && historyResult.status === "fulfilled") {
      const forecast = forecastResult.value.courses?.[0];
      const seasonal = seasonalResult.value;
      const history = historyResult.value;
      const outlook = buildDailyClimateOutlook(seasonal, history.days, asOfLocalDate, 90);
      const snapshot = buildEightCountrySnapshotRecord({
        countryCode: region.countryCode,
        countryNameZh: region.countryNameZh,
        subregionId: region.id,
        subregionLabel: region.label || region.subregion || region.id,
        representativeCourseId: course.id,
        representativeCourseName: course.name || course.nameZh || course.id,
        representativePoint: { latitude: point.latitude, longitude: point.longitude },
        timezone,
        retrievedAt: new Date().toISOString(),
        asOfLocalDate,
        forecastDaily: forecast?.daily || null,
        seasonal,
        historicalDays: history.days || [],
        outlook,
        commitSha: process.env.GITHUB_SHA || null
      });
      resultRecord.snapshot = snapshot;
      const requiredForecast = [
        "precipitation_probability_max", "precipitation_sum",
        "temperature_2m_min", "temperature_2m_max", "weather_code",
        ...(region.countryCode === "JP" || region.countryCode === "KR" ? ["snowfall_sum"] : [])
      ];
      // Open-Meteo commonly returns a partial final forecast day. Require the
      // first 15 valid days; retain day 16 with nulls rather than mislabelling it.
      // Snapshot playability grading separately fails closed when minimum
      // temperature is missing, or when JP/KR actual weather_code is missing.
      const completeForecast = snapshot.forecast.daily.time.length === 16
        && requiredForecast.every(key =>
          snapshot.forecast.daily.fields[key]?.slice(0, 15).length === 15
          && snapshot.forecast.daily.fields[key].slice(0, 15).every(finite));
      const seasonalAvailable = snapshot.quality.seasonalWeeklyFieldsAvailable || snapshot.quality.seasonalMonthlyFieldsAvailable;
      const historyAvailable = snapshot.historicalClimateReference.days.length === 74;
      resultRecord.status = completeForecast && seasonalAvailable && historyAvailable ? "complete" : "partial";
      resultRecord.warnings = [];
      if (snapshot.quality.forecastDay16HasMissingValues) resultRecord.warnings.push("D16 contains provider nulls; D01-D15 are checked separately.");
      if (!completeForecast) resultRecord.errors.push("Required D01-D15 forecast fields incomplete");
      if (!seasonalAvailable) resultRecord.errors.push("No valid weekly/monthly seasonal signals");
      if (!historyAvailable) resultRecord.errors.push("Historical daily baseline incomplete");
      if (!seasonalAvailable) resultRecord.errors.push("No valid weekly/monthly seasonal signals");
      if (!historyAvailable) resultRecord.errors.push("Historical daily baseline incomplete");
    }
  } catch (error) {
    resultRecord.errors.push(String(error?.message || error));
  }
  records.push(resultRecord);
  if ((index + 1) % 5 === 0) console.log("Archived", index + 1, "/", regions.length, "regional points");
  await pause(350);
}

const includedRecords = records.filter(row => row.scopeStatus === "included");
const excludedOkinawa = records.filter(row => row.scopeStatus === "excluded-okinawa-live-validation").length;
const complete = includedRecords.filter(row => row.status === "complete").length;
const partial = includedRecords.filter(row => row.status === "partial").length;
const failed = includedRecords.filter(row => row.status === "failed").length;
const report = {
  schemaVersion: 1,
  archiveType: "asia-golf-climate-eight-country-daily-forecast-snapshot",
  runDateTaipei: branchDate,
  runDateTimezone: "Asia/Taipei",
  generatedAt: new Date().toISOString(),
  localDateRange: referenceDates.length ? { earliest: referenceDates.sort()[0], latest: referenceDates.at(-1) } : null,
  scope: { countries: countryOrder, countryCount: 8, subregionCount: regions.length, liveValidationSubregions: includedRecords.length, excludedOkinawaSubregions: excludedOkinawa },
  method: "One representative point per active subregion. The five Okinawa subregions are excluded from live API validation by prior decision; their static historical climatology remains in the 80-region registry. D01-D15 core daily fields are the completeness gate; D16 is retained with provider nulls when the endpoint has not populated all fields. Each record stores D01-D16 daily forecast, D17-D90 seasonal-plus-historical estimate, 1991-2020 ERA5 daily climate reference, monthly grades and source coverage. Japan/Korea retain snowfall; other six countries do not apply snow rules. Missing values remain null.",
  counts: { complete, partial, failed, excludedByScope: excludedOkinawa, total: records.length },
  allRegionsComplete: complete === includedRecords.length,
  records
};

const outputDir = new URL("../data/eight-country-forecast-snapshots/", import.meta.url);
await fs.mkdir(outputDir, { recursive: true });
const outputFile = new URL(branchDate + ".json", outputDir);
await fs.writeFile(outputFile, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({
  output: "data/eight-country-forecast-snapshots/" + branchDate + ".json",
  generatedAt: report.generatedAt, counts: report.counts,
  allRegionsComplete: report.allRegionsComplete
}, null, 2));
if (records.length !== 80 || excludedOkinawa !== 5 || partial > 0 || failed > 0) process.exitCode = 1;
