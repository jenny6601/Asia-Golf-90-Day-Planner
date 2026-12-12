const finite = value => typeof value === "number" && Number.isFinite(value);

function normalizeDay(provider, row) {
  if (!row || typeof row.date !== "string") return null;
  const common = {
    precipitationMm: null,
    precipitationProbabilityPct: null,
    temperatureMaxC: null,
    temperatureMinC: null
  };
  if (provider === "weatherApi") return {
    ...common,
    precipitationMm: finite(row.precipitationMm) ? row.precipitationMm : null,
    precipitationProbabilityPct: finite(row.precipitationProbabilityPct) ? row.precipitationProbabilityPct : null,
    temperatureMaxC: finite(row.temperatureMaxC) ? row.temperatureMaxC : null,
    temperatureMinC: finite(row.temperatureMinC) ? row.temperatureMinC : null
  };
  if (provider === "openWeather") return {
    ...common,
    precipitationMm: finite(row.precipitationMm) ? row.precipitationMm : null,
    precipitationProbabilityPct: finite(row.precipitationProbabilityPct) ? row.precipitationProbabilityPct : null,
    temperatureMaxC: finite(row.temperatureMaxC) ? row.temperatureMaxC : null,
    temperatureMinC: finite(row.temperatureMinC) ? row.temperatureMinC : null
  };
  if (provider === "visualCrossing") return {
    ...common,
    precipitationMm: finite(row.precipitation) ? row.precipitation : null,
    precipitationProbabilityPct: finite(row.precipitationProbability) ? row.precipitationProbability : null,
    temperatureMaxC: finite(row.high) ? row.high : null,
    temperatureMinC: finite(row.low) ? row.low : null
  };
  if (provider === "foreca") return {
    ...common,
    precipitationMm: finite(row.precipitation) ? row.precipitation : null,
    precipitationProbabilityPct: finite(row.precipitationProbability) ? row.precipitationProbability : null,
    temperatureMaxC: finite(row.high) ? row.high : null,
    temperatureMinC: finite(row.low) ? row.low : null
  };
  return null;
}

function metricSpread(sourceRows, field) {
  const values = Object.values(sourceRows).map(row => row?.[field]).filter(finite).sort((a, b) => a - b);
  if (!values.length) return { sourceCount: 0, min: null, max: null, spread: null, median: null };
  const middle = Math.floor(values.length / 2);
  const median = values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
  return {
    sourceCount: values.length,
    min: values[0],
    max: values[values.length - 1],
    spread: values[values.length - 1] - values[0],
    median
  };
}

/**
 * Builds a diagnostic-only comparison for overlapping local calendar dates.
 * It does not rank providers, infer accuracy, impute missing values, or alter
 * the production forecast/fusion pipeline.
 */
export function buildProviderProbeComparison(probe, snapshotsByCourseId = {}) {
  if (!Array.isArray(probe?.results)) throw new TypeError("probe.results must be an array");
  const regions = probe.results.map(item => {
    const snapshot = snapshotsByCourseId[item.representativeCourseId] || null;
    const sourceDays = {
      weatherApi: item.providers?.weatherApi?.data?.daily || [],
      openWeather: item.providers?.openWeather?.data?.daily || [],
      visualCrossing: snapshot?.sources?.visualCrossing?.daily || [],
      foreca: snapshot?.sources?.foreca?.daily || []
    };
    const normalized = Object.fromEntries(Object.entries(sourceDays).map(([provider, rows]) => [
      provider,
      new Map(rows.map(row => [row.date, normalizeDay(provider, row)]).filter(([, value]) => value))
    ]));
    const dates = [...new Set(Object.values(normalized).flatMap(map => [...map.keys()]))].sort();
    const days = dates.map(date => {
      const sources = Object.fromEntries(Object.entries(normalized).map(([provider, map]) => [provider, map.get(date) || null]));
      return {
        date,
        sources,
        metrics: {
          precipitationMm: metricSpread(sources, "precipitationMm"),
          precipitationProbabilityPct: metricSpread(sources, "precipitationProbabilityPct"),
          temperatureMaxC: metricSpread(sources, "temperatureMaxC"),
          temperatureMinC: metricSpread(sources, "temperatureMinC")
        }
      };
    });
    const sourceRetrievedAt = {
      weatherApi: item.providers?.weatherApi?.data?.retrievedAt || null,
      openWeather: item.providers?.openWeather?.data?.retrievedAt || null,
      visualCrossing: snapshot?.sources?.visualCrossing?.retrievedAt || null,
      foreca: snapshot?.sources?.foreca?.retrievedAt || null
    };
    const retrievalEpochs = Object.values(sourceRetrievedAt).map(value => Date.parse(value)).filter(Number.isFinite);
    const retrievalTimeSpreadHours = retrievalEpochs.length > 1
      ? Math.round((Math.max(...retrievalEpochs) - Math.min(...retrievalEpochs)) / 3600000 * 100) / 100
      : null;
    return {
      countryCode: item.countryCode,
      subregionId: item.subregionId,
      representativeCourseId: item.representativeCourseId,
      probeRetrievedAt: item.providers?.weatherApi?.data?.retrievedAt || item.providers?.openWeather?.data?.retrievedAt || null,
      sourceRetrievedAt,
      retrievalTimeSpreadHours,
      comparisonSnapshotAt: snapshot?.generatedAt || null,
      sourceCoverage: Object.fromEntries(Object.entries(normalized).map(([provider, map]) => [provider, map.size])),
      days
    };
  });
  return {
    schemaVersion: 1,
    reportType: "diagnostic-provider-spread-not-accuracy",
    generatedAt: new Date().toISOString(),
    sourceScope: probe.scope || null,
    regions,
    totals: {
      regions: regions.length,
      regionsWithAllFourSources: regions.filter(region => Object.values(region.sourceCoverage).every(count => count > 0)).length,
      days: regions.reduce((sum, region) => sum + region.days.length, 0),
      daysWithAllFourSources: regions.reduce((sum, region) => sum + region.days.filter(day => Object.values(day.sources).every(Boolean)).length, 0)
    },
    interpretation: "Forecast disagreement and coverage only. This report is not an accuracy score because no verifying observations are included. Missing values remain null; no provider is promoted or fused."
  };
}
