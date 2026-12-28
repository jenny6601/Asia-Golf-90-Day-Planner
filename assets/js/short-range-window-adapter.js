/**
 * Build 09:00-15:00 local-time daily forecasts from every available provider.
 * Each metric is fused independently; absent or invalid provider values are
 * excluded and the remaining configured weights are renormalized.
 */
import { fuseDailyForecast } from "./daily-weighted-fusion.js";

const finite = value => typeof value === "number" && Number.isFinite(value);
const localDateTime = value => {
  if (typeof value !== "string") return null;
  const match = value.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):/);
  return match ? { date: match[1], hour: Number(match[2]) } : null;
};
const mean = values => {
  const valid = values.filter(finite);
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
};
const min = values => {
  const valid = values.filter(finite);
  return valid.length ? Math.min(...valid) : null;
};
const max = values => {
  const valid = values.filter(finite);
  return valid.length ? Math.max(...valid) : null;
};
const mode = values => {
  const valid = values.filter(value => typeof value === "string" && value.trim());
  if (!valid.length) return null;
  const counts = new Map();
  for (const value of valid) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
};
const addDays = (date, offset) => {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

function summarizeProviderHours(rows, date) {
  const hours = (Array.isArray(rows) ? rows : []).filter(row => {
    const parsed = localDateTime(row?.time);
    return parsed && parsed.date === date && parsed.hour >= 9 && parsed.hour <= 15;
  }).sort((a, b) => String(a.time).localeCompare(String(b.time)));
  if (!hours.length) return null;
  return {
    date,
    providerHourCount: hours.length,
    temperatureMinEstimateC: min(hours.map(row => row.temperature)),
    temperatureMaxEstimateC: max(hours.map(row => row.temperature)),
    feelsLikeMinEstimateC: min(hours.map(row => row.feelsLike)),
    feelsLikeMaxEstimateC: max(hours.map(row => row.feelsLike)),
    precipitationAmountEstimateMm: hours.every(row => finite(row.precipitation))
      ? hours.reduce((sum, row) => sum + row.precipitation, 0) : null,
    rainProbabilityPct: mean(hours.map(row => row.precipitationProbability)),
    weatherTendency: mode(hours.map(row => row.conditions)),
    hourly: hours.map(row => ({
      time: row.time,
      temperatureC: finite(row.temperature) ? row.temperature : null,
      feelsLikeC: finite(row.feelsLike) ? row.feelsLike : null,
      precipitationMm: finite(row.precipitation) ? row.precipitation : null,
      rainProbabilityPct: finite(row.precipitationProbability) ? row.precipitationProbability : null,
      conditions: row.conditions ?? null,
      icon: row.icon ?? row.symbol ?? null
    }))
  };
}

export function buildNineToFifteenDailyRows(snapshot, referenceDate, horizonDays = 16, providerWeights) {
  if (!snapshot || typeof snapshot !== "object" || !snapshot.sources) {
    return { rows: {}, coverage: { availableDays: 0, expectedDays: horizonDays } };
  }
  if (!Number.isInteger(horizonDays) || horizonDays < 1 || horizonDays > 16) {
    throw new RangeError("horizonDays must be 1..16");
  }
  const rows = {};
  const sources = snapshot.sources;
  const providerKeys = Object.keys(sources);
  for (let offset = 0; offset < horizonDays; offset++) {
    const date = addDays(referenceDate, offset);
    const providerSummaries = {};
    for (const [provider, source] of Object.entries(sources)) {
      const summary = summarizeProviderHours(source?.hourly, date);
      if (summary) providerSummaries[provider] = summary;
    }
    if (!Object.keys(providerSummaries).length) continue;

    const fusionInput = Object.fromEntries(Object.entries(providerSummaries).map(([provider, summary]) => [
      provider, {
        date,
        precipitationMm: summary.precipitationAmountEstimateMm,
        precipitationProbabilityPct: summary.rainProbabilityPct,
        temperatureMaxC: summary.temperatureMaxEstimateC,
        temperatureMinC: summary.temperatureMinEstimateC,
        feelsLikeMaxC: summary.feelsLikeMaxEstimateC,
        feelsLikeMinC: summary.feelsLikeMinEstimateC
      }
    ]));
    const fused = fuseDailyForecast(fusionInput, providerWeights);
    const metric = key => fused.metrics[key].value;
    const allHourly = Object.entries(providerSummaries).flatMap(([provider, summary]) =>
      summary.hourly.map(hour => ({ provider, ...hour }))
    );
    rows[date] = {
      temperatureMinEstimateC: metric("temperatureMinC"),
      temperatureMaxEstimateC: metric("temperatureMaxC"),
      feelsLikeMinEstimateC: metric("feelsLikeMinC"),
      feelsLikeMaxEstimateC: metric("feelsLikeMaxC"),
      precipitationAmountEstimateMm: metric("precipitationMm"),
      rainProbabilityPct: metric("precipitationProbabilityPct"),
      weatherTendency: mode(Object.values(providerSummaries).map(row => row.weatherTendency)),
      playWindow: { localStart: "09:00", localEnd: "15:00", hourly: allHourly },
      sourceContribution: Object.fromEntries(Object.entries(providerSummaries).map(([provider, summary]) =>
        [provider, { providerHourCount: summary.providerHourCount }]
      )),
      sourceCount: Object.keys(providerSummaries).length,
      fusion: {
        method: "dynamic-weighted-mean",
        metrics: fused.metrics,
        availableProviderCount: fused.availableProviderCount
      }
    };
  }
  return {
    rows,
    coverage: {
      availableDays: Object.keys(rows).length,
      expectedDays: horizonDays,
      providerCounts: providerKeys.reduce((acc, provider) => {
        acc[provider] = Object.values(rows).filter(row => row.sourceContribution?.[provider]).length;
        return acc;
      }, {})
    }
  };
}

/**
 * Attach independently probed providers to a forecast snapshot without
 * mutating the original cache record. Only successful, non-empty hourly
 * responses are attached; timestamps remain in provider-local time.
 */
export function attachProbeSourcesToSnapshot(snapshot, probeResult) {
  if (!snapshot || typeof snapshot !== "object" || !snapshot.sources) {
    throw new TypeError("snapshot with sources is required");
  }
  if (!probeResult || typeof probeResult !== "object") {
    return { ...snapshot, sources: { ...snapshot.sources } };
  }
  const sources = { ...snapshot.sources };
  const candidates = {
    xweather: probeResult.providers?.xweather,
    wwo: probeResult.providers?.worldWeatherOnline
  };
  for (const [provider, response] of Object.entries(candidates)) {
    const data = response?.status === "success" ? response.data : null;
    if (!Array.isArray(data?.hourly) || data.hourly.length === 0) continue;
    sources[provider] = {
      provider: data.provider || provider,
      retrievedAt: data.retrievedAt || null,
      timezone: data.timezone || snapshot.course?.timezone || null,
      hourly: data.hourly.map(row => ({
        time: row.time || row.localTime || null,
        temperature: finite(row.temperatureC) ? row.temperatureC : null,
        feelsLike: finite(row.feelsLikeC) ? row.feelsLikeC : null,
        precipitation: finite(row.precipitationMm) ? row.precipitationMm : null,
        precipitationProbability: finite(row.precipitationProbabilityPct)
          ? row.precipitationProbabilityPct : null,
        conditions: row.condition ?? null,
        icon: row.icon ?? null,
        snowCm: finite(row.snowCm) ? row.snowCm : null
      }))
    };
  }
  return { ...snapshot, sources };
}
