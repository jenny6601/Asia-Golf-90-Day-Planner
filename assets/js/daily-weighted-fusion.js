const finite = value => typeof value === "number" && Number.isFinite(value);

export const DEFAULT_PROVIDER_WEIGHTS = Object.freeze({
  visualCrossing: 1,
  foreca: 1,
  xweather: 1,
  wwo: 1,
  weatherApi: 1,
  openWeather: 1
});

export const DAILY_FUSION_METRICS = Object.freeze([
  "precipitationMm",
  "precipitationProbabilityPct",
  "temperatureMaxC",
  "temperatureMinC",
  "feelsLikeMaxC",
  "feelsLikeMinC"
]);

/**
 * Fuses one local calendar day using only valid values for each metric.
 * Weights are normalized independently for each metric and day.
 */
export function fuseDailyForecast(sourcesByProvider, configuredWeights = DEFAULT_PROVIDER_WEIGHTS) {
  if (!sourcesByProvider || typeof sourcesByProvider !== "object" || Array.isArray(sourcesByProvider)) {
    throw new TypeError("sourcesByProvider must be an object");
  }
  const rows = Object.values(sourcesByProvider).filter(row => row && typeof row.date === "string");
  const dates = [...new Set(rows.map(row => row.date))];
  if (dates.length > 1) throw new Error("All source rows must refer to the same local date");
  const date = dates[0] || null;
  const metrics = {};
  for (const metric of DAILY_FUSION_METRICS) {
    const available = Object.entries(sourcesByProvider)
      .filter(([provider, row]) => row && row.date === date && finite(row[metric]) &&
        finite(configuredWeights[provider] ?? 1) && (configuredWeights[provider] ?? 1) > 0)
      .map(([provider, row]) => ({ provider, value: row[metric], baseWeight: configuredWeights[provider] ?? 1 }));
    const totalWeight = available.reduce((sum, item) => sum + item.baseWeight, 0);
    const normalized = available.map(item => ({
      provider: item.provider, value: item.value, weight: item.baseWeight / totalWeight
    }));
    metrics[metric] = {
      value: totalWeight > 0 ? normalized.reduce((sum, item) => sum + item.value * item.weight, 0) : null,
      sourceCount: normalized.length,
      providers: normalized.map(item => item.provider),
      weights: Object.fromEntries(normalized.map(item => [item.provider, item.weight]))
    };
  }
  return {
    date, metrics,
    availableProviderCount: Object.values(sourcesByProvider).filter(row => row && row.date === date).length,
    rule: "Per-day, per-metric dynamic weight normalization; missing values excluded, never imputed."
  };
}

export function fuseDailyForecastSeries(sourceSeriesByProvider, configuredWeights = DEFAULT_PROVIDER_WEIGHTS) {
  if (!sourceSeriesByProvider || typeof sourceSeriesByProvider !== "object" || Array.isArray(sourceSeriesByProvider)) {
    throw new TypeError("sourceSeriesByProvider must be an object");
  }
  const byDate = new Map();
  for (const [provider, rows] of Object.entries(sourceSeriesByProvider)) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (!row || typeof row.date !== "string") continue;
      if (!byDate.has(row.date)) byDate.set(row.date, {});
      byDate.get(row.date)[provider] = row;
    }
  }
  return [...byDate.keys()].sort().map(date => fuseDailyForecast(byDate.get(date), configuredWeights));
}
