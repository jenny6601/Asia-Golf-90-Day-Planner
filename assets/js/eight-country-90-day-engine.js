/**
 * First-version eight-country / 79-active-region 90-day forecast assembly.
 * D01-D16: supplied merged operational daily forecast.
 * D17-D41: EC46 weekly signal + same-calendar-day regional climate normal.
 * D42-D45: weighted EC46-to-SEAS5 transition estimate + daily climate normal.
 * D46-D90: SEAS5 monthly signal + same-calendar-day regional climate normal.
 *
 * Pure orchestration only. Acquisition, persistence and UI remain external.
 */
import { FORECAST_COUNTRIES, buildForecastPlan } from "./forecast-engine.js";
import { normalizeStoredEra5RegionDailyNormals } from "./forecast-evidence-adapter.js";
import { buildRegionalDailyWeatherPatterns } from "./daily-weather-pattern-engine.js";
import { applyAnalogDailySequence } from "./analog-daily-sequence-engine.js";

const addDays = (date, offset) => {
  const value = new Date(date + "T12:00:00Z");
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
};
const validDate = value => typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value + "T12:00:00Z")) &&
  new Date(value + "T12:00:00Z").toISOString().slice(0, 10) === value;

function asMap(input) {
  if (input instanceof Map) return input;
  if (Array.isArray(input)) return new Map(input.filter(Boolean)
    .map(row => [row.region?.id ?? row.subregionId ?? row.id, row]));
  if (input && typeof input === "object") return new Map(Object.entries(input));
  return new Map();
}

function flattenRegistry(registry) {
  if (!Array.isArray(registry?.countries)) throw new TypeError("regionRegistry.countries is required");
  const expected = [...FORECAST_COUNTRIES].sort();
  const actual = registry.countries.map(row => row.countryCode).sort();
  if (actual.length !== expected.length || actual.some((code, index) => code !== expected[index])) {
    throw new TypeError("region registry must contain exactly the fixed eight countries");
  }
  const registeredRegions = registry.countries.flatMap(country =>
    (country.subregions ?? []).map(region => ({ ...region, countryCode: country.countryCode }))
  );
  if (registeredRegions.length !== 80 || new Set(registeredRegions.map(region => region.id)).size !== 80) {
    throw new TypeError("region registry must contain exactly 80 unique registered subregions");
  }
  const excludedRegions = registeredRegions.filter(region => region.forecastExcluded === true);
  const regions = registeredRegions.filter(region => region.forecastExcluded !== true);
  if (regions.length !== 79 || excludedRegions.length !== 1 ||
      excludedRegions[0]?.id !== "JP-OKI-YAEYAMA") {
    throw new TypeError("forecast registry must contain 79 active regions and explicitly exclude Yaeyama");
  }
  for (const region of regions) {
    if (!FORECAST_COUNTRIES.includes(region.countryCode) ||
        typeof region.id !== "string" || !region.id.startsWith(region.countryCode + "-") ||
        typeof region.candidateCoordinates?.timezone !== "string") {
      throw new TypeError("invalid regional identity or timezone: " + String(region.id));
    }
  }
  return regions;
}

/**
 * Assemble 7,110 active regional daily records from already acquired source data.
 * shortRangeDailyByRegion is the existing VC/Foreca/operational merged feed;
 * seasonalEvidenceByRegion is the normalized regional EC46/SEAS5 provider bundle.
 */
export function buildEightCountry90DayForecast({
  regionRegistry,
  referenceDate,
  referenceDateByRegion = null,
  climateNormalsDataset,
  shortRangeDailyByRegion = null,
  seasonalEvidenceByRegion = null,
  historicalDailyRecordsByRegion = null
} = {}) {
  if (!validDate(referenceDate)) throw new TypeError("referenceDate must be a valid YYYY-MM-DD date");
  const regions = flattenRegistry(regionRegistry);
  const shortByRegion = asMap(shortRangeDailyByRegion);
  const seasonalInput = seasonalEvidenceByRegion?.results ?? seasonalEvidenceByRegion;
  const seasonalByRegion = asMap(seasonalInput);
  const localDates = asMap(referenceDateByRegion);
  const historicalByRegion = asMap(historicalDailyRecordsByRegion);

  const regionPlans = regions.map(region => {
    const localReferenceDate = localDates.get(region.id) ?? referenceDate;
    if (!validDate(localReferenceDate)) throw new TypeError("invalid local reference date for " + region.id);
    const dates = Array.from({ length: 90 }, (_, index) => addDays(localReferenceDate, index));
    const seasonal = seasonalByRegion.get(region.id) ?? {};
    let climateNormals = [];
    let climateNormalError = null;
    const climateNormalRegionId = region.id === "JP-OKI-MIYAKO"
      ? "JP-OKI-OUTER-ISLANDS"
      : region.id;
    try {
      climateNormals = normalizeStoredEra5RegionDailyNormals(
        climateNormalsDataset, climateNormalRegionId, dates.slice(16)
      );
    } catch (error) {
      climateNormalError = error instanceof Error ? error.message : String(error);
    }
    const plan = buildForecastPlan({
      countryCode: region.countryCode,
      subregionId: region.id,
      timezone: region.candidateCoordinates.timezone,
      representativePointId: region.representativeCourseId ?? null,
      referenceDate: localReferenceDate,
      dates,
      shortRangeDaily: shortByRegion.get(region.id) ?? null,
      climateNormals,
      weeklySignals: seasonal.weeklySignals ?? [],
      monthlySignals: seasonal.monthlySignals ?? [],
      provenance: {
        forecast: shortByRegion.has(region.id) ? { source: "merged-short-range-daily-feed" } : null,
        weeklySignal: seasonal.sourceEvidence?.weekly ?? seasonal.provenance?.weeklySignal ?? null,
        monthlySignal: seasonal.sourceEvidence?.monthly ?? seasonal.provenance?.monthlySignal ?? null,
        climateNormal: climateNormals.length ? {
          source: climateNormals[0].sourceEvidence?.source ?? "stored-regional-daily-climate-normal",
          sourceVersion: climateNormals[0].sourceEvidence?.sourceVersion ?? null,
          referencePeriod: "1991-2020"
        } : null
      }
    });
    plan.records = buildRegionalDailyWeatherPatterns(plan.records);
    const historicalDailyRecords = historicalByRegion.get(region.id);
    if ((Array.isArray(historicalDailyRecords) && historicalDailyRecords.length) ||
        (historicalDailyRecords?.daily?.time?.length > 0)) {
      plan.records = applyAnalogDailySequence(plan.records, historicalDailyRecords);
    }
    return {
      regionId: region.id,
      countryCode: region.countryCode,
      localReferenceDate,
      status: plan.status,
      counts: plan.counts,
      climateNormalError,
      climateNormalSourceRegionId: climateNormals.length ? climateNormalRegionId : null,
      seasonalEvidenceStatus: seasonal.status ?? "not-supplied",
      historicalDailySequenceRecords: Array.isArray(historicalDailyRecords)
        ? historicalDailyRecords.length
        : historicalDailyRecords?.daily?.time?.length ?? 0,
      plan
    };
  });

  const counts = regionPlans.reduce((totals, region) => {
    for (const [status, count] of Object.entries(region.counts)) {
      totals[status] = (totals[status] ?? 0) + count;
    }
    return totals;
  }, {});
  return {
    schemaVersion: 1,
    engineId: "ASIA_EIGHT_COUNTRY_90_DAY_V1",
    referenceDate,
    regionCount: regionPlans.length,
    expectedDailyRecords: regionPlans.length * 90,
    counts,
    regionPlans,
    policy: {
      shortRange: "D01-D16 supplied merged operational daily forecast",
      extendedRange: "D17-D41 EC46 weekly signal + regional daily climate normal",
      transitionBridge: "D42-D45 weighted EC46-to-SEAS5 transition; D42 100/0, D43 75/25, D44 50/50, D45 25/75",
      seasonalRange: "D46-D90 SEAS5 monthly signal + regional daily climate normal",
      historicalDataIsSupplementOnly: true,
      era5LandUsed: false,
      seas5HindcastUsed: false,
      stationDataUsed: false,
      productionEnabled: false,
      uiConnected: false,
      excludedRegionIds: ["JP-OKI-YAEYAMA"],
      activeRegionCount: regionPlans.length
    }
  };
}
