import { classifyMonthlyDay, summarizeMonthlyWeather } from "./monthly-weather-summary.js";
import { assessEnvironmentalUnsuitability, hasRequiredEnvironmentalSafetyData } from "./playability-rules.js";

export const EIGHT_COUNTRY_SNAPSHOT_SCHEMA_VERSION = 1;
const DAILY_FIELDS = [
  "precipitation_probability_max",
  "precipitation_sum",
  "temperature_2m_min",
  "temperature_2m_max",
  "weather_code"
];
const SNOW_FIELDS = ["snowfall_sum", "snow_depth_mean"];
const WEEKLY_FIELDS = [
  "precipitation_mean", "precipitation_anomaly", "precipitation_efi",
  "precipitation_anomaly_gt0", "temperature_2m_anomaly"
];
const MONTHLY_FIELDS = [
  "precipitation_mean", "precipitation_anomaly", "temperature_2m_anomaly"
];
const finite = value => typeof value === "number" && Number.isFinite(value);
const validDate = value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T12:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const copySeries = (source, key, length) => {
  const values = source?.[key];
  if (!Array.isArray(values) || values.length !== length) return Array(length).fill(null);
  return values.map(value => finite(value) ? value : null);
};
function normalizeSection(section, fields) {
  if (!section || !Array.isArray(section.time) || !section.time.length) {
    return { time: [], fields: {}, coverage: {} };
  }
  const time = section.time.map(value => String(value).slice(0, 10));
  const fieldsOut = {};
  const coverage = {};
  for (const key of fields) {
    const values = copySeries(section, key, time.length);
    fieldsOut[key] = values;
    coverage[key] = {
      valid: values.filter(finite).length,
      expected: time.length
    };
  }
  return { time, fields: fieldsOut, coverage };
}
export function buildEightCountrySnapshotRecord({
  countryCode, countryNameZh, subregionId, subregionLabel,
  representativeCourseId, representativeCourseName,
  representativePoint, timezone, retrievedAt, asOfLocalDate,
  forecastDaily, seasonal, historicalDays = [], outlook = [],
  commitSha = null
} = {}) {
  if (!["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"].includes(countryCode)) {
    throw new TypeError("Unsupported countryCode");
  }
  if (typeof subregionId !== "string" || !subregionId.trim()) throw new TypeError("subregionId is required");
  if (!representativePoint || !finite(representativePoint.latitude) || !finite(representativePoint.longitude)) {
    throw new TypeError("representativePoint is invalid");
  }
  if (typeof timezone !== "string" || !timezone.trim()) throw new TypeError("timezone is required");
  if (!validDate(asOfLocalDate)) throw new TypeError("asOfLocalDate must be YYYY-MM-DD");
  if (typeof retrievedAt !== "string" || !Number.isFinite(Date.parse(retrievedAt))) throw new TypeError("retrievedAt must be an ISO timestamp");

  const dailyFields = countryCode === "JP" || countryCode === "KR"
    ? [...DAILY_FIELDS, ...SNOW_FIELDS] : DAILY_FIELDS;
  const daily = normalizeSection(forecastDaily, dailyFields);
  const weekly = normalizeSection(seasonal?.weekly, WEEKLY_FIELDS);
  const monthly = normalizeSection(seasonal?.monthly, MONTHLY_FIELDS);
  const historicalByDate = new Map((historicalDays || []).map(row => [row.date, row]));
  const history = (historicalDays || []).map(row => ({
    date: row.date,
    sampleYears: finite(row.sampleYears) ? row.sampleYears : null,
    rainSampleYears: finite(row.rainSampleYears) ? row.rainSampleYears : null,
    temperatureSampleYears: finite(row.temperatureSampleYears) ? row.temperatureSampleYears : null,
    rainFrequency: finite(row.rainFrequency) ? row.rainFrequency : null,
    rainMean: finite(row.rainMean) ? row.rainMean : null,
    rainP90: finite(row.rainP90) ? row.rainP90 : null,
    highMean: finite(row.highMean) ? row.highMean : null,
    lowMean: finite(row.lowMean) ? row.lowMean : null,
    highP90: finite(row.highP90) ? row.highP90 : null,
    lowP10: finite(row.lowP10) ? row.lowP10 : null,
    snowfallMeanCm: countryCode === "JP" || countryCode === "KR"
      ? (finite(row.snowfallMeanCm) ? row.snowfallMeanCm : null) : null,
    snowfallDayFrequency: countryCode === "JP" || countryCode === "KR"
      ? (finite(row.snowfallDayFrequency) ? row.snowfallDayFrequency : null) : null
  }));
  const outlookRows = (outlook || []).map(row => {
    const historicalRow = historicalByDate.get(row.date) || row.historical || {};
    return {
    date: row.date, lead: row.lead, band: row.band,
    highEstimate: finite(row.highEstimate) ? row.highEstimate : null,
    lowEstimate: finite(row.lowEstimate) ? row.lowEstimate : null,
    rainEstimate: finite(row.rainEstimate) ? row.rainEstimate : null,
    rainChanceEstimate: finite(row.rainChanceEstimate) ? row.rainChanceEstimate : null,
    rainP10Estimate: finite(row.rainP10Estimate) ? row.rainP10Estimate : null,
    rainP90Estimate: finite(row.rainP90Estimate) ? row.rainP90Estimate : null,
    temperatureUncertainty: row.temperatureUncertainty && typeof row.temperatureUncertainty === "object" ? {
      high: row.temperatureUncertainty.high ?? null,
      low: row.temperatureUncertainty.low ?? null,
      wideningFactor: finite(row.temperatureUncertainty.wideningFactor) ? row.temperatureUncertainty.wideningFactor : null,
      method: row.temperatureUncertainty.method || "not-available"
    } : null,
    temperatureHistoricalReference: row.temperatureHistoricalReference && typeof row.temperatureHistoricalReference === "object" ? {
      highP90: finite(row.temperatureHistoricalReference.highP90) ? row.temperatureHistoricalReference.highP90 : null,
      lowP10: finite(row.temperatureHistoricalReference.lowP10) ? row.temperatureHistoricalReference.lowP10 : null,
      referencePeriod: row.temperatureHistoricalReference.referencePeriod || "1991-2020",
      method: row.temperatureHistoricalReference.method || "historical-percentile-reference-not-forecast-interval"
    } : null,
    confidenceScoreMeaning: row.confidenceScoreMeaning || "資料來源與樣本覆蓋指標，不代表經驗證的逐日預報準確率",
    sourceType: row.sourceType,
    historicalRainSampleYears: historicalRow.rainSampleYears ?? null,
    historicalTemperatureSampleYears: historicalRow.temperatureSampleYears ?? null,
    historicalSnowfallMeanCm: finite(historicalRow.snowfallMeanCm) ? historicalRow.snowfallMeanCm : null,
    historicalSnowfallDayFrequency: finite(historicalRow.snowfallDayFrequency) ? historicalRow.snowfallDayFrequency : null
  };
  });

  const months = new Map();
  for (let offset = 0; offset < 90; offset++) {
    const date = new Date(Date.parse(asOfLocalDate + "T12:00:00Z") + offset * 86400000).toISOString().slice(0, 10);
    const month = date.slice(0, 7);
    if (!months.has(month)) months.set(month, { expectedDates: [], days: [] });
    months.get(month).expectedDates.push(date);
  }
  const addMonthDay = (date, classification) => {
    const month = date.slice(0, 7);
    if (!months.has(month)) months.set(month, { expectedDates: [], days: [] });
    months.get(month).days.push({ date, grade: classification.grade, status: classification.status });
  };
  for (let i = 0; i < daily.time.length; i++) {
    const date = daily.time[i];
    if (!hasRequiredEnvironmentalSafetyData({
      countryCode,
      lowTemp: daily.fields.temperature_2m_min[i],
      weatherCodes: [daily.fields.weather_code[i]],
      snowfall: daily.fields.snowfall_sum?.[i],
      actualForecast: true
    })) continue;
    let classification = classifyMonthlyDay({
      rainFrequency: daily.fields.precipitation_probability_max[i],
      rainAmount: daily.fields.precipitation_sum[i],
      highTemp: daily.fields.temperature_2m_max[i]
    });
    const environmentalRisk = assessEnvironmentalUnsuitability({
      countryCode,
      lowTemp: daily.fields.temperature_2m_min[i],
      weatherCodes: [daily.fields.weather_code[i]],
      snowfall: daily.fields.snowfall_sum?.[i]
    });
    if (environmentalRisk.unsuitable) classification = { grade: 3, status: "不適", playable: false };
    if (classification) addMonthDay(date, classification);
  }
  for (const row of outlookRows) {
    if (!hasRequiredEnvironmentalSafetyData({ countryCode, lowTemp: row.lowEstimate, actualForecast: false })) continue;
    let classification = classifyMonthlyDay({
      rainFrequency: row.rainChanceEstimate,
      rainAmount: row.rainEstimate,
      highTemp: row.highEstimate
    });
    const environmentalRisk = assessEnvironmentalUnsuitability({
      countryCode,
      lowTemp: row.lowEstimate,
      // Historical snowfall normals are climatology, not evidence of snow on this specific future date.
    });
    if (environmentalRisk.unsuitable) classification = { grade: 3, status: "不適", playable: false };
    if (classification) addMonthDay(row.date, classification);
  }
  const monthlyAssessment = [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, bucket]) => {
    const summary = summarizeMonthlyWeather(bucket.days, asOfLocalDate, bucket.expectedDates);
    return {
      month,
      summary: { label: summary.label, counts: summary.counts, validDays: summary.validDays, expectedDays: summary.expectedDays, coverage: summary.coverage },
      dailyGrades: bucket.days
    };
  });

  return {
    schemaVersion: EIGHT_COUNTRY_SNAPSHOT_SCHEMA_VERSION,
    recordType: "eight-country-regional-daily-snapshot",
    retrievedAt,
    providerIssueTime: null,
    providerIssueTimeStatus: "not-exposed-by-current-forecast-endpoint",
    commitSha,
    geography: {
      countryCode, countryNameZh, subregionId, subregionLabel,
      representativeCourseId, representativeCourseName,
      representativePoint, timezone, asOfLocalDate
    },
    forecast: {
      provider: "Open-Meteo Forecast API",
      horizonDays: 16,
      daily: { time: daily.time, fields: daily.fields, coverage: daily.coverage }
    },
    seasonal: {
      provider: seasonal?.provider ?? "Open-Meteo Seasonal Forecast API",
      model: seasonal?.model ?? null,
      weekly: { time: weekly.time, fields: weekly.fields, coverage: weekly.coverage },
      monthly: { time: monthly.time, fields: monthly.fields, coverage: monthly.coverage }
    },
    historicalClimateReference: {
      provider: "Stored ERA5 1991-2020 80-region daily normals",
      isForecast: false,
      days: history
    },
    longRangeEstimate: {
      isDeterministicDailyForecast: false,
      days: outlookRows
    },
    monthlyAssessment,
    quality: {
      forecastDateCount: daily.time.length,
      forecastDailyFieldsComplete: Object.values(daily.coverage).every(x => x.valid === x.expected && x.expected > 0),
      forecastFirst15DaysComplete: daily.time.length >= 15 && [
        ...DAILY_FIELDS,
        ...(countryCode === "JP" || countryCode === "KR" ? ["snowfall_sum"] : [])
      ].every(key => daily.fields[key]?.slice(0, 15).length === 15 && daily.fields[key].slice(0, 15).every(finite)),
      forecastDay16HasMissingValues: daily.time.length >= 16 && [
        ...DAILY_FIELDS,
        ...(countryCode === "JP" || countryCode === "KR" ? ["snowfall_sum"] : [])
      ].some(key => !finite(daily.fields[key]?.[15])),
      seasonalWeeklyFieldsAvailable: Object.values(weekly.coverage).some(x => x.valid > 0),
      seasonalMonthlyFieldsAvailable: Object.values(monthly.coverage).some(x => x.valid > 0),
      historicalReferenceDays: history.length,
      longRangeEstimateDays: outlookRows.length,
      snowRuleApplies: countryCode === "JP" || countryCode === "KR",
      missingValuesRemainNull: true,
      historicalFrequencyIsNotDailyRainProbability: true
    }
  };
}
