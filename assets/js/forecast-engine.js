/**
 * Eight-country forecast orchestration boundary.
 *
 * This module selects the correct evidence for each lead-time band and emits
 * one canonical record per requested local date. It does not fetch data,
 * invent daily weather from weekly/monthly aggregates, rank trips, or render UI.
 */
import { classifyLeadDay } from "./forecast-maturity.js";
import { estimateRegionalDailyOutlook } from "./daily-estimator.js";

export const FORECAST_COUNTRIES = Object.freeze(["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"]);
export const DAILY_RECORD_SCHEMA_VERSION = 1;

const DAY_MS = 86400000;
const finite = value => typeof value === "number" && Number.isFinite(value);
const firstFinite = (...values) => values.find(finite) ?? null;
const validDate = value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T12:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const dateOffset = (date, reference) =>
  Math.round((Date.parse(date + "T12:00:00Z") - Date.parse(reference + "T12:00:00Z")) / DAY_MS);
const monthKey = date => date.slice(0, 7);
const normalizeMap = input => {
  if (input instanceof Map) return input;
  if (Array.isArray(input)) return new Map(input.filter(x => x && validDate(x.date)).map(x => [x.date, x]));
  if (input && typeof input === "object") return new Map(Object.entries(input));
  return new Map();
};
const signalForDate = (input, date, kind) => {
  const rows = Array.isArray(input) ? input : input && typeof input === "object" ? Object.values(input) : [];
  const matching = rows.filter(row => {
    if (!row || typeof row !== "object") return false;
    if (kind === "monthly") return row.month === monthKey(date) || row.date?.slice?.(0, 7) === monthKey(date);
    const from = row.validFrom ?? row.startDate ?? row.date;
    const to = row.validTo ?? row.endDate ?? row.date;
    return typeof from === "string" && typeof to === "string" && from <= date && date <= to;
  });
  return matching.length ? matching[matching.length - 1] : null;
};
const latestWeeklySignalBefore = (input, date) => {
  const active = signalForDate(input, date, "weekly");
  if (active) return active;
  const rows = Array.isArray(input) ? input : input && typeof input === "object" ? Object.values(input) : [];
  const eligible = rows.filter(row => {
    const to = row?.validTo ?? row?.endDate ?? row?.date;
    return typeof to === "string" && to < date && dateOffset(date, to) <= 7;
  }).sort((a, b) => {
    const aTo = a.validTo ?? a.endDate ?? a.date;
    const bTo = b.validTo ?? b.endDate ?? b.date;
    return bTo.localeCompare(aTo);
  });
  return eligible[0] ?? null;
};
const buildTransitionSignal = (weeklySignals, monthlySignals, date, leadDay) => {
  const weekly = latestWeeklySignalBefore(weeklySignals, date);
  const monthly = signalForDate(monthlySignals, date, "monthly");
  const weeklyWeight = ({ 42: 1, 43: 0.75, 44: 0.5, 45: 0.25 })[leadDay];
  const monthlyWeight = 1 - weeklyWeight;
  const keys = ["temperatureAnomalyC", "wetDayFrequencyAnomalyPp", "precipitationEfi"];
  const blended = {};
  for (const key of keys) {
    const w = finite(weekly?.[key]);
    const m = finite(monthly?.[key]);
    if (w && m) blended[key] = weekly[key] * weeklyWeight + monthly[key] * monthlyWeight;
    else if (w) blended[key] = weekly[key];
    else if (m) blended[key] = monthly[key];
  }
  const hasWeekly = keys.some(key => finite(weekly?.[key]));
  const hasMonthly = keys.some(key => finite(monthly?.[key]));
  if (!hasWeekly && !hasMonthly) return null;
  return {
    ...blended,
    modelFamily: "ECMWF-EC46 + ECMWF-SEAS5 transition blend",
    sourceCoverage: hasWeekly && hasMonthly ? "dual-source" : hasWeekly ? "weekly-only" : "monthly-only",
    blendWeights: { weekly: weeklyWeight, monthly: monthlyWeight },
    sourcePeriods: {
      weeklyValidFrom: weekly?.validFrom ?? null,
      weeklyValidTo: weekly?.validTo ?? null,
      monthly: monthly?.month ?? null
    }
  };
};
const hasMillimetrePrecipitationAnomaly = value =>
  finite(value?.precipitationAnomaly) &&
  ["mm", "millimeter", "millimeters", "millimetre", "millimetres"].includes(
    String(value?.precipitationAnomalyUnit ?? "").trim().toLowerCase()
  );
const hasNumericSignal = value => !!value && (
  finite(value.temperatureAnomalyC) || finite(value.wetDayFrequencyAnomalyPp) ||
  hasMillimetrePrecipitationAnomaly(value) || finite(value.precipitationEfi)
);
const sourceMeta = (provenance, key) => provenance?.[key] ?? null;

function normalizeWeatherValues(row, kind) {
  if (!row || typeof row !== "object") return {
    precipitationAmountEstimateMm: null,
    precipitationRangeMm: null,
    precipitationRiskCategory: null,
    wetDayFrequencyEstimatePct: null,
    temperatureMinEstimateC: null,
    temperatureMaxEstimateC: null,
    feelsLikeMinEstimateC: null,
    feelsLikeMaxEstimateC: null,
    weatherCode: null,
    snowfallEstimateMm: null,
    weatherTendency: null,
    cloudCoverTendency: null,
    sunshineTendency: null,
    windSpeedEstimateMs: null,
    precipitationTendency: null,
    dailyGolfConditionsAdvisory: null
  };
  const short = kind === "short";
  return {
    precipitationAmountEstimateMm: short ? firstFinite(
      row.precipitationAmountEstimateMm, row.rainfallAmountEstimateMm,
      row.rainEstimate, row.precipitation_sum, row.rainfallAmountMm
    ) : null,
    precipitationRangeMm: short ? (row.precipitationRangeMm ?? row.rainRangeMm ?? null) : null,
    precipitationRiskCategory: short ? (row.precipitationRiskCategory ?? row.rainRiskCategory ?? null) : null,
    // Long-range wet-day frequency is never represented as a date-specific rain probability.
    rainProbabilityPct: short ? firstFinite(
      row.rainProbabilityPct, row.precipitationProbabilityMax, row.precipitationProbability
    ) : null,
    wetDayFrequencyEstimatePct: short ? null : firstFinite(
      row.wetDayFrequencyEstimatePct, row.rainChanceEstimate, row.rainFrequency
    ),
    temperatureMinEstimateC: firstFinite(
      row.temperatureMinEstimateC, row.temperatureLowEstimateC, row.lowEstimate,
      row.temperature_2m_min, row.low
    ),
    temperatureMaxEstimateC: firstFinite(
      row.temperatureMaxEstimateC, row.temperatureHighEstimateC, row.highEstimate,
      row.temperature_2m_max, row.high
    ),
    feelsLikeMinEstimateC: firstFinite(row.feelsLikeMinEstimateC, row.apparent_temperature_min, row.apparentMin),
    feelsLikeMaxEstimateC: firstFinite(row.feelsLikeMaxEstimateC, row.apparent_temperature_max, row.apparentMax),
    weatherCode: firstFinite(row.weatherCode, row.weather_code, row.code),
    snowfallEstimateMm: firstFinite(row.snowfallEstimateMm, row.snowfallMm, row.snowfall_sum, row.snowfall, row.snowAmountMm, row.snowfallAmountMm, row.snowCm != null ? row.snowCm * 10 : null),
    weatherTendency: row.weatherTendency ?? row.weather ?? null,
    cloudCoverTendency: row.cloudCoverTendency ?? row.cloudTendency ?? null,
    sunshineTendency: row.sunshineTendency ?? null,
    windSpeedEstimateMs: firstFinite(row.windSpeedEstimateMs, row.windMean, row.wind_speed_10m_mean),
    precipitationTendency: row.precipitationTendency ?? null,
    dailyGolfConditionsAdvisory: row.dailyGolfConditionsAdvisory ?? row.playability ?? row.suitability ?? null,
    playWindow: short ? (row.playWindow ?? null) : null
  };
}

function recordStatus(weather, requiredSignal, dailyEstimate, climateNormal) {
  const values = [
    weather.precipitationAmountEstimateMm,
    weather.temperatureMinEstimateC,
    weather.temperatureMaxEstimateC,
    weather.feelsLikeMinEstimateC,
    weather.feelsLikeMaxEstimateC,
    weather.weatherCode
  ];
  const count = values.filter(finite).length;
  if (dailyEstimate && requiredSignal && climateNormal && count >= 2) return "available";
  if (count > 0) return "partial";
  return "unavailable";
}

/**
 * Build the canonical per-region daily forecast plan.
 *
 * Inputs are already fetched/normalized by provider adapters. D17-D90 daily
 * estimates must be supplied by the selected daily estimator; this orchestrator
 * deliberately does not disaggregate a weekly/monthly aggregate into fake
 * deterministic daily values.
 */
export function buildForecastPlan({
  countryCode,
  subregionId,
  timezone,
  representativePointId = null,
  referenceDate,
  dates,
  shortRangeDaily = null,
  dailyEstimates = null,
  weeklySignals = [],
  monthlySignals = [],
  climateNormals = null,
  provenance = {}
} = {}) {
  if (!FORECAST_COUNTRIES.includes(countryCode)) throw new TypeError("unsupported countryCode");
  if (typeof subregionId !== "string" || !subregionId.trim()) throw new TypeError("subregionId is required");
  if (typeof timezone !== "string" || !timezone.trim()) throw new TypeError("timezone is required");
  if (!validDate(referenceDate)) throw new TypeError("referenceDate must be a valid local YYYY-MM-DD date");
  if (!Array.isArray(dates) || !dates.length || !dates.every(validDate)) throw new TypeError("dates must be a non-empty array of valid local dates");
  if (!dates.every((date, index) => index === 0 || date > dates[index - 1])) throw new TypeError("dates must be strictly increasing");

  const shortMap = normalizeMap(shortRangeDaily);
  const estimateMap = normalizeMap(dailyEstimates);
  const normalMap = normalizeMap(climateNormals);

  const records = dates.map(date => {
    const leadDay = dateOffset(date, referenceDate) + 1;
    const maturity = classifyLeadDay(leadDay - 1);
    const base = {
      schemaVersion: DAILY_RECORD_SCHEMA_VERSION,
      recordType: "asia-golf-regional-daily-forecast",
      geography: { countryCode, subregionId: subregionId.trim(), timezone, representativePointId },
      dateLocal: date,
      leadDay,
      horizonBand: maturity.band,
      recordNature: maturity.band === "D01-D16" ? "operational-forecast" :
        maturity.band === "OUT-OF-RANGE" ? "out-of-range" : "estimated-daily-outlook",
      maturityDescription: maturity.description
    };

    if (maturity.band === "OUT-OF-RANGE") {
      return { ...base, status: "out-of-range", weather: normalizeWeatherValues(null, "long"),
        evidence: { forecast: null, dailyEstimate: null, weeklySignal: null, monthlySignal: null, climateNormal: null },
        confidenceByVariable: {}, provenance: {}, missingInputs: ["lead-day-outside-D01-D90"] };
    }

    if (maturity.band === "D01-D16") {
      const raw = shortMap.get(date) ?? null;
      const weather = normalizeWeatherValues(raw, "short");
      const available = !!raw && Object.values(weather).some(value => value !== null);
      return {
        ...base, recordNature: "operational-forecast",
        status: available ? "available" : "unavailable",
        weather,
        evidence: { forecast: raw, dailyEstimate: null, weeklySignal: null, monthlySignal: null, climateNormal: null },
        confidenceByVariable: raw?.confidenceByVariable ?? {},
        provenance: { forecast: sourceMeta(provenance, "forecast") },
        missingInputs: available ? [] : ["short-range-daily-forecast"]
      };
    }

    const suppliedEstimate = estimateMap.get(date) ?? null;
    const normal = normalMap.get(date) ?? null;
    const weekly = maturity.band === "D17-D41" ? signalForDate(weeklySignals, date, "weekly") : null;
    const monthly = maturity.band === "D46-D90" ? signalForDate(monthlySignals, date, "monthly") : null;
    const bridge = maturity.band === "D42-D45-BRIDGE"
      ? buildTransitionSignal(weeklySignals, monthlySignals, date, leadDay) : null;
    const requiredSignal = maturity.band === "D17-D41" ? weekly :
      maturity.band === "D42-D45-BRIDGE" ? bridge : monthly;
    const canEstimate = maturity.band !== "D42-D45-BRIDGE" || !!bridge;
    const generatedEstimate = !suppliedEstimate && normal && canEstimate
      ? estimateRegionalDailyOutlook({
          dateLocal: date,
          leadDay,
          climateNormal: normal,
          weeklySignal: weekly,
          monthlySignal: monthly,
          bridgeSignal: bridge
        })
      : null;
    const estimate = suppliedEstimate ?? generatedEstimate;
    const weather = normalizeWeatherValues(estimate, "long");
    const signalAvailable = !!requiredSignal && hasNumericSignal(requiredSignal);
    const missingInputs = [];
    if (!estimate) missingInputs.push("daily-estimate");
    if (!signalAvailable) missingInputs.push(maturity.band === "D17-D41" ? "weekly-forecast-signal" :
      maturity.band === "D42-D45-BRIDGE" ? "weekly-monthly-transition-signals" : "monthly-seasonal-signal");
    if (!normal) missingInputs.push("regional-daily-climate-prior");

    const status = recordStatus(weather, signalAvailable, estimate, normal);
    return {
      ...base,
      status,
      dailyEstimateOrigin: suppliedEstimate ? "upstream-daily-estimate" :
        generatedEstimate ? "regional-daily-estimator-v1" : null,
      weather,
      evidence: {
        forecast: null,
        dailyEstimate: estimate,
        weeklySignal: weekly,
        monthlySignal: monthly,
        bridgeSignal: bridge,
        climateNormal: normal
      },
      confidenceByVariable: estimate?.confidenceByVariable ?? {},
      uncertainty: estimate?.uncertainty ?? null,
      provenance: {
        dailyEstimate: suppliedEstimate ? sourceMeta(provenance, "dailyEstimate") :
          generatedEstimate ? { method: "regional-daily-estimator-v1" } : null,
        weeklySignal: weekly ? sourceMeta(provenance, "weeklySignal") : null,
        monthlySignal: monthly ? sourceMeta(provenance, "monthlySignal") : null,
        bridgeSignal: bridge ? {
          method: "weighted-ec46-seas5-transition",
          weeklyWeight: bridge.blendWeights.weekly,
          monthlyWeight: bridge.blendWeights.monthly,
          sourceCoverage: bridge.sourceCoverage,
          weekly: sourceMeta(provenance, "weeklySignal"),
          monthly: sourceMeta(provenance, "monthlySignal")
        } : null,
        climateNormal: normal ? sourceMeta(provenance, "climateNormal") : null
      },
      missingInputs,
      policy: {
        dailyRainProbabilityPct: null,
        wetDayFrequencyIsNotDailyRainProbability: true,
        aggregateSignalWasNotCopiedToDailyWeather: true,
        transitionBlendWeights: bridge?.blendWeights ?? null,
        transitionSourceCoverage: bridge?.sourceCoverage ?? null,
        rankingInputEligible: false
      }
    };
  });

  const counts = records.reduce((acc, row) => {
    acc[row.status] = (acc[row.status] ?? 0) + 1;
    return acc;
  }, {});
  return {
    schemaVersion: DAILY_RECORD_SCHEMA_VERSION,
    engineId: "ASIA_GOLF_FORECAST_ORCHESTRATOR",
    status: records.every(row => row.status === "available") ? "complete" :
      records.some(row => row.status === "available" || row.status === "partial") ? "partial" : "unavailable",
    geography: { countryCode, subregionId: subregionId.trim(), timezone, representativePointId },
    referenceDate,
    requestedDates: dates.length,
    counts,
    records,
    activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
  };
}
