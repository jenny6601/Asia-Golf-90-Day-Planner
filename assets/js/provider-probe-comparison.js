const finite = value => typeof value === "number" && Number.isFinite(value);

function dateKey(value) {
  if (typeof value !== "string") return null;
  const match = value.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}
function aggregateHourlyDays(rows) {
  const grouped = new Map();
  for (const row of rows) {
    const date = dateKey(row.time);
    if (!date) continue;
    if (!grouped.has(date)) grouped.set(date, []);
    grouped.get(date).push(row);
  }
  return [...grouped].map(([date, dayRows]) => {
    const rain = dayRows.map(row => row.precipitationMm);
    const complete = dayRows.length === 24 && rain.every(finite);
    const temps = dayRows.map(row => row.temperatureC).filter(finite);
    return { date, precipitationMm: complete ? rain.reduce((a,b)=>a+b,0) : null,
      precipitationProbabilityPct: null,
      temperatureMaxC: temps.length ? Math.max(...temps) : null,
      temperatureMinC: temps.length ? Math.min(...temps) : null };
  });
}
function aggregateWwoDays(data) {
  if (!data) return [];
  const grouped = new Map();
  for (const row of data.hourly || []) {
    const date = dateKey(row.localTime || row.time);
    if (!date) continue;
    if (!grouped.has(date)) grouped.set(date, []);
    grouped.get(date).push(row);
  }
  const dailyRows = Array.isArray(data.dailySummary) ? data.dailySummary : (data.daily || []);
  return dailyRows.map(day => {
    const rows = grouped.get(day.date) || [];
    const rain = rows.map(row => row.precipitationMm);
    const complete = rows.length === 24 && rain.every(finite);
    const maxC = finite(day.temperatureMaxC) ? day.temperatureMaxC : day.maxTemperatureC;
    const minC = finite(day.temperatureMinC) ? day.temperatureMinC : day.minTemperatureC;
    return { date: day.date, precipitationMm: complete ? rain.reduce((a,b)=>a+b,0) : null,
      precipitationProbabilityPct: null,
      temperatureMaxC: finite(maxC) ? maxC : null,
      temperatureMinC: finite(minC) ? minC : null };
  });
}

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
  if (provider === "xweather" || provider === "wwo") return {
    ...common,
    precipitationMm: finite(row.precipitationMm) ? row.precipitationMm : null,
    precipitationProbabilityPct: finite(row.precipitationProbabilityPct) ? row.precipitationProbabilityPct : null,
    temperatureMaxC: finite(row.temperatureMaxC) ? row.temperatureMaxC : null,
    temperatureMinC: finite(row.temperatureMinC) ? row.temperatureMinC : null
  };
  return null;
}

function localIntervalKey(value) {
  if (typeof value !== "string") return null;
  const match = value.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):\d{2}/);
  if (!match) return null;
  const hour = Number(match[2]);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  const startHour = Math.floor(hour / 3) * 3;
  return { date: match[1], startHour, key: match[1] + "T" + String(startHour).padStart(2, "0") + ":00" };
}

function buildThreeHourIntervals(item, snapshot) {
  const sourceRows = {
    weatherApi: { rows: item.providers?.weatherApi?.data?.hourly || [], resolution: "hourly" },
    openWeather: { rows: item.providers?.openWeather?.data?.hourly || [], resolution: "three-hourly" },
    visualCrossing: { rows: snapshot?.sources?.visualCrossing?.hourly || [], resolution: "hourly" },
    foreca: { rows: snapshot?.sources?.foreca?.threeHourly || [], resolution: "three-hourly" },
    xweather: { rows: item.providers?.xweather?.data?.hourly || [], resolution: "hourly" },
    wwo: { rows: item.providers?.wwo?.data?.hourly || [], resolution: "hourly" }
  };
  const grouped = {};
  for (const [provider, config] of Object.entries(sourceRows)) {
    const map = new Map();
    for (const row of config.rows) {
      const parsed = localIntervalKey(row.time);
      if (!parsed) continue;
      if (!map.has(parsed.key)) map.set(parsed.key, []);
      map.get(parsed.key).push(row);
    }
    grouped[provider] = { map, resolution: config.resolution };
  }
  const keys = [...new Set(Object.values(grouped).flatMap(value => [...value.map.keys()]))]
    .filter(key => {
      const hour = Number(key.slice(11, 13));
      return hour >= 9 && hour < 15;
    }).sort();
  return keys.map(key => {
    const sources = {};
    for (const [provider, config] of Object.entries(grouped)) {
      const rows = config.map.get(key) || [];
      if (!rows.length) { sources[provider] = null; continue; }
      const first = rows[0];
      const hourly = config.resolution === "hourly";
      const rainValues = rows.map(row => provider === "visualCrossing" || provider === "foreca" ? row.precipitation : row.precipitationMm);
      const rainComplete = rainValues.length === (hourly ? 3 : 1) && rainValues.every(finite);
      const precipitationMm = rainComplete
        ? Math.round(rainValues.reduce((sum, value) => sum + value, 0) * 100) / 100
        : null;
      const probabilityValues = rows.map(row =>
        provider === "visualCrossing" || provider === "foreca"
          ? row.precipitationProbability
          : row.precipitationProbabilityPct
      );
      const probabilityComplete = probabilityValues.length === (hourly ? 3 : 1) && probabilityValues.every(finite);
      const precipitationProbabilityMaxPct = probabilityComplete ? Math.max(...probabilityValues) : null;
      const startRow = rows.find(row => {
        const parsed = localIntervalKey(row.time);
        return parsed && parsed.startHour === Number(key.slice(11, 13));
      });
      const temperatureC = startRow
        ? (provider === "visualCrossing" || provider === "foreca" ? startRow.temperature : startRow.temperatureC)
        : null;
      const feelsLikeC = startRow
        ? (provider === "visualCrossing" || provider === "foreca" ? startRow.feelsLike : startRow.feelsLikeC)
        : null;
      sources[provider] = {
        precipitationMm,
        precipitationProbabilityMaxPct,
        temperatureAtIntervalStartC: finite(temperatureC) ? temperatureC : null,
        feelsLikeAtIntervalStartC: finite(feelsLikeC) ? feelsLikeC : null,
        sourceRows: rows.length,
        expectedRows: hourly ? 3 : 1,
        resolution: config.resolution
      };
    }
    return {
      intervalStartLocal: key,
      intervalEndLocal: key.slice(0, 11) + String(Number(key.slice(11, 13)) + 3).padStart(2, "0") + ":00",
      sources,
      metrics: {
        precipitationMm: metricSpread(sources, "precipitationMm"),
        precipitationProbabilityMaxPct: metricSpread(sources, "precipitationProbabilityMaxPct"),
        temperatureAtIntervalStartC: metricSpread(sources, "temperatureAtIntervalStartC"),
        feelsLikeAtIntervalStartC: metricSpread(sources, "feelsLikeAtIntervalStartC")
      }
    };
  });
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
      foreca: snapshot?.sources?.foreca?.daily || [],
      xweather: aggregateHourlyDays(item.providers?.xweather?.data?.hourly || []),
      wwo: aggregateWwoDays(item.providers?.wwo?.data || null)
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
      foreca: snapshot?.sources?.foreca?.retrievedAt || null,
      xweather: item.providers?.xweather?.data?.retrievedAt || null,
      wwo: item.providers?.wwo?.data?.retrievedAt || null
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
      days,
      threeHourIntervals: buildThreeHourIntervals(item, snapshot)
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
      regionsWithAllSixSources: regions.filter(region => Object.values(region.sourceCoverage).every(count => count > 0)).length,
      days: regions.reduce((sum, region) => sum + region.days.length, 0),
      daysWithAllSixSources: regions.reduce((sum, region) => sum + region.days.filter(day => Object.values(day.sources).every(Boolean)).length, 0)
    },
    interpretation: "Forecast disagreement and coverage only. This report is not an accuracy score because no verifying observations are included. Missing values remain null; no provider is promoted or fused."
  };
}
