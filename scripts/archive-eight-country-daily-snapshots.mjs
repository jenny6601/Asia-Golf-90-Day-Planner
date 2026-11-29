import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { fetchCourseForecast } from "../assets/js/weather-api.js";
import { fetchCourseSeasonalForecast, fetchCourseHistoricalWeekNormals } from "../assets/js/long-range-api.js";
import { buildDailyClimateOutlook } from "../assets/js/daily-climate-outlook.js";
import { buildEightCountrySnapshotRecord } from "../assets/js/eight-country-snapshot.js";

const countryOrder = ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"];
const finite = value => typeof value === "number" && Number.isFinite(value);
const addDays = (date, amount) => {
  const value = new Date(date + "T12:00:00Z");
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
};
const localDate = timezone => new Intl.DateTimeFormat("en-CA", {
  timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit"
}).format(new Date());
const retrievedAt = new Date().toISOString();
const commitSha = process.env.GITHUB_SHA || null;
const fileCache = new Map();

async function fetchSnapshotInput(input, options = {}) {
  const url = input instanceof URL ? input : new URL(input);
  if (url.protocol === "file:") {
    let bytes = fileCache.get(url.href);
    if (!bytes) {
      bytes = await fs.readFile(fileURLToPath(url));
      fileCache.set(url.href, bytes);
    }
    return new Response(bytes, { status: 200, headers: { "content-type": "application/json" } });
  }
  return fetch(input, { ...options, signal: AbortSignal.timeout(60000) });
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

const [countries, courses, registry] = await Promise.all([
  fs.readFile(new URL("../config/global/countries.json", import.meta.url), "utf8").then(JSON.parse),
  fs.readFile(new URL("../config/global/courses.json", import.meta.url), "utf8").then(JSON.parse),
  fs.readFile(new URL("../config/global/weather-subregions.json", import.meta.url), "utf8").then(JSON.parse)
]);
const subregions = registry.countries.flatMap(group =>
  (group.subregions || []).map(region => ({
    ...region, countryCode: group.countryCode, countryNameZh: group.countryNameZh
  }))
).sort((a, b) =>
  countryOrder.indexOf(a.countryCode) - countryOrder.indexOf(b.countryCode) ||
  a.id.localeCompare(b.id)
);
const courseById = new Map(courses.map(course => [course.id, course]));
if (countries.length !== 8 || subregions.length !== 80) {
  throw new Error("Expected exactly eight countries and 80 regional representative points");
}

const records = [];
const errors = [];
for (const [index, region] of subregions.entries()) {
  const baseCourse = courseById.get(region.representativeCourseId);
  const resultMeta = {
    countryCode: region.countryCode,
    subregionId: region.id,
    representativeCourseId: region.representativeCourseId,
    retrievedAt
  };
  try {
    if (!baseCourse) throw new Error("Representative course missing from course catalog");
    const point = region.candidateCoordinates;
    if (!finite(point?.latitude) || !finite(point?.longitude) || !point?.timezone) {
      throw new Error("Representative climate point or timezone is invalid");
    }
    const asOfLocalDate = localDate(point.timezone);
    const representativeCourse = {
      ...baseCourse,
      latitude: point.latitude,
      longitude: point.longitude,
      timezone: point.timezone,
      regionalClimate: {
        subregionId: region.id,
        representativePoint: { latitude: point.latitude, longitude: point.longitude },
        timezone: point.timezone
      }
    };
    const dates = Array.from({ length: 74 }, (_, day) => addDays(asOfLocalDate, 16 + day));
    const [forecast, seasonal, historical] = await Promise.all([
      fetchCourseForecast([representativeCourse], fetchSnapshotInput),
      fetchCourseSeasonalForecast(representativeCourse, fetchSnapshotInput),
      fetchCourseHistoricalWeekNormals(representativeCourse, dates, fetchSnapshotInput)
    ]);
    const daily = forecast.courses?.[0]?.daily;
    if (!daily?.time?.length) throw new Error("Forecast API returned no daily date axis");
    const outlook = buildDailyClimateOutlook(seasonal, historical.days, asOfLocalDate, 90);
    const record = buildEightCountrySnapshotRecord({
      countryCode: region.countryCode,
      countryNameZh: region.countryNameZh,
      subregionId: region.id,
      subregionLabel: region.label || region.subregion,
      representativeCourseId: representativeCourse.id,
      representativeCourseName: representativeCourse.name,
      representativePoint: { latitude: point.latitude, longitude: point.longitude },
      timezone: point.timezone,
      retrievedAt,
      asOfLocalDate,
      forecastDaily: daily,
      seasonal,
      historicalDays: historical.days,
      outlook,
      commitSha
    });
    const coreForecastFields = [
      "precipitation_probability_max", "precipitation_sum",
      "temperature_2m_min", "temperature_2m_max"
    ];
    const coreForecastComplete = coreForecastFields.every(key =>
      record.forecast.daily.coverage[key]?.valid === record.forecast.daily.coverage[key]?.expected &&
      record.forecast.daily.coverage[key]?.expected === 16
    );
    const snowComplete = !record.quality.snowRuleApplies || ["snowfall_sum", "snow_depth_mean"].every(key =>
      record.forecast.daily.coverage[key]?.valid === record.forecast.daily.coverage[key]?.expected &&
      record.forecast.daily.coverage[key]?.expected === 16
    );
    const longRangeComplete = record.historicalClimateReference.days.length === 74 &&
      record.longRangeEstimate.days.length === 74;
    const seasonalAvailable = record.quality.seasonalWeeklyFieldsAvailable ||
      record.quality.seasonalMonthlyFieldsAvailable;
    record.quality.coreForecastFieldsComplete = coreForecastComplete;
    record.quality.snowFieldsComplete = snowComplete;
    record.quality.longRangeInputsComplete = longRangeComplete;
    record.quality.seasonalSignalAvailable = seasonalAvailable;
    record.quality.regionPass = record.forecast.daily.time.length === 16 &&
      coreForecastComplete && snowComplete && longRangeComplete && seasonalAvailable;
    records.push(record);
  } catch (error) {
    const failure = { ...resultMeta, error: String(error) };
    errors.push(failure);
    records.push({
      schemaVersion: 1,
      recordType: "eight-country-regional-daily-snapshot-error",
      ...failure,
      quality: { regionPass: false, missingValuesRemainNull: true }
    });
  }
  if ((index + 1) % 5 === 0) {
    console.log("Archived regional snapshots:", index + 1, "/", subregions.length,
      "| errors:", errors.length);
  }
  await pause(250);
}

const allRegionsCollected = records.length === 80 && errors.length === 0;
const passedRegions = records.filter(record => record.quality?.regionPass === true).length;
const report = {
  schemaVersion: 1,
  archiveType: "eight-country-daily-retrieval-snapshot",
  retrievedAt,
  commitSha,
  scope: "Eight countries, 80 regional representative points; one representative point per subregion.",
  timestampSemantics: {
    retrievedAt: "System retrieval time, not provider model issue time.",
    providerIssueTime: null,
    validTime: "Provider local-calendar daily valid dates, with each region timezone retained.",
    strictLeadTimeVerification: false
  },
  counts: {
    expectedRegions: 80,
    records: records.length,
    collectedWithoutFetchError: records.length - errors.length,
    passedRegions,
    failedRegions: 80 - passedRegions,
    fetchErrors: errors.length
  },
  allRegionsCollected,
  allRegionsPassed: allRegionsCollected && passedRegions === 80,
  method: "Capture D01-D16 daily forecast inputs, JP/KR snowfall fields only, weekly/monthly seasonal signals, stored 1991-2020 regional ERA5 daily normals and the separate D17-D90 climate estimate. No UI or recommendation weights are changed.",
  limitations: [
    "The current Forecast API does not expose provider model issue time; retrieval snapshots cannot establish strict forecast lead-time skill.",
    "D17-D90 records are seasonal-signal plus historical-climate estimates, not deterministic daily forecasts.",
    "Historical wet-day frequency is not a calibrated daily precipitation probability.",
    "This archive measures data availability and supports forecast-evolution analysis; accuracy verification requires later pairing with independent station observations."
  ],
  errors,
  regions: records
};
const stamp = retrievedAt.replace(/[:.]/g, "-");
const outputPath = "data/eight-country/forecast-snapshots/" + stamp + ".json";
const artifactPath = "artifacts/eight-country-snapshots/" + stamp + ".json";
await fs.mkdir("data/eight-country/forecast-snapshots", { recursive: true });
await fs.mkdir("artifacts/eight-country-snapshots", { recursive: true });
const serialized = JSON.stringify(report);
await fs.writeFile(outputPath, serialized);
await fs.writeFile(artifactPath, serialized);
const summary = [
  "# Eight-country daily forecast retrieval snapshot",
  "",
  "- Retrieved at: " + retrievedAt,
  "- Regions collected: " + (records.length - errors.length) + "/80",
  "- Regions passing data completeness gates: " + passedRegions + "/80",
  "- Fetch errors: " + errors.length,
  "- Provider issue time: unavailable; retrieval time is not substituted.",
  "- Daily forecast: D01-D16; long-range estimate: D17-D90.",
  "- Snowfall fields: Japan and South Korea only.",
  "",
  "| Country | Regions | Collected | Passed |",
  "|---|---:|---:|---:|",
  ...countryOrder.map(code => {
    const rows = records.filter(row => row.geography?.countryCode === code || row.countryCode === code);
    const name = rows.find(row => row.geography?.countryNameZh)?.geography.countryNameZh || code;
    return "| " + name + " | " + rows.length + " | " +
      rows.filter(row => row.recordType === "eight-country-regional-daily-snapshot").length + " | " +
      rows.filter(row => row.quality?.regionPass === true).length + " |";
  }),
  "",
  "## Interpretation",
  "",
  "- A passing record confirms required data fields and archive structure, not forecast accuracy.",
  "- Historical climate and D17-D90 estimates remain separate from D01-D16 daily forecast.",
  "- Independent station observations and provider issue-time/run identity are still required for strict skill verification."
].join("\n");
await fs.writeFile("artifacts/eight-country-snapshots/README.md", summary);
console.log(summary);
if (!report.allRegionsPassed) process.exitCode = 1;
