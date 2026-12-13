const COUNTRY_COUNTS = { JP: 37, KR: 6, CN: 7, VN: 6, TH: 7, MY: 8, SG: 1, ID: 8 };
const PROVIDERS = [
  { id: "visualCrossing", label: "Visual Crossing", type: "course" },
  { id: "foreca", label: "Foreca", type: "course" },
  { id: "weatherApi", label: "WeatherAPI", type: "batch" },
  { id: "openWeather", label: "OpenWeather", type: "batch" },
  { id: "xweather", label: "Xweather", type: "new" },
  { id: "worldWeatherOnline", label: "World Weather Online", type: "new" }
];
const LEAD_BUCKETS = [
  { id: "0-24h", min: 0, max: 24 },
  { id: "24-72h", min: 24, max: 72 },
  { id: "3-7d", min: 72, max: 168 },
  { id: "7-14d", min: 168, max: 336 }
];
const finite = value => typeof value === "number" && Number.isFinite(value);
const dateOrdinal = value => {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return Date.UTC(year, month - 1, day) / 86400000;
};
const localClock = (iso, timezone) => {
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):/.exec(iso || "");
  if (match) return { date: match[1], hour: Number(match[2]) };
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date(iso));
  const get = type => parts.find(part => part.type === type)?.value;
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
};
const retrievalClock = (iso, timezone) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date(iso));
  const get = type => parts.find(part => part.type === type)?.value;
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
};
const leadHours = (retrievedAt, validLocal, timezone) => {
  const retrieved = retrievalClock(retrievedAt, timezone);
  return (dateOrdinal(validLocal.date) - dateOrdinal(retrieved.date)) * 24 + validLocal.hour - retrieved.hour;
};
const bucketFor = hours => LEAD_BUCKETS.find(bucket => hours >= bucket.min && hours < bucket.max)?.id || null;
const normalizeRow = (providerId, row) => ({
  time: row.time || row.dateTimeISO || null,
  precipitationMm: row.precipitationMm ?? row.precipitation ?? null,
  precipitationProbabilityPct: row.precipitationProbabilityPct ?? row.precipitationProbability ?? null,
  temperatureC: row.temperatureC ?? row.temperature ?? null,
  feelsLikeC: row.feelsLikeC ?? row.feelsLike ?? null,
  snowCm: providerId === "xweather" ? (row.snowCm ?? null) : null
});

export function buildSixSourceDaylightEvaluation(batchFiles, generatedAt = new Date().toISOString(), supportingData = {}) {
  if (!Array.isArray(batchFiles) || batchFiles.length !== 8) throw new Error("Expected exactly eight Xweather/WWO batch files.");
  const all = [];
  const batchMetadata = [];
  for (let index = 0; index < batchFiles.length; index++) {
    const data = batchFiles[index];
    const expectedBatch = index + 1;
    if (data?.batch !== expectedBatch || !Array.isArray(data.results) || data.results.length !== 10) {
      throw new Error(`New-provider batch ${expectedBatch} must contain exactly 10 regions.`);
    }
    batchMetadata.push({ batch: expectedBatch, generatedAt: data.generatedAt, totals: data.totals || {} });
    all.push(...data.results);
  }
  const ids = all.map(item => item.regionId);
  if (all.length !== 80 || new Set(ids).size !== 80) throw new Error("Expected 80 unique regional representatives.");
  const countryCounts = Object.fromEntries(Object.keys(COUNTRY_COUNTS).map(code => [code, all.filter(item => item.countryCode === code).length]));
  for (const [code, expected] of Object.entries(COUNTRY_COUNTS)) {
    if (countryCounts[code] !== expected) throw new Error(`Country coverage mismatch for ${code}: expected ${expected}, found ${countryCounts[code]}.`);
  }

  const legacyBatches = supportingData.legacyBatches || [];
  if (legacyBatches.length !== 8) throw new Error("Expected eight existing WeatherAPI/OpenWeather batches.");
  const legacyByRegion = new Map();
  for (let index = 0; index < legacyBatches.length; index++) {
    const batch = legacyBatches[index];
    if (batch?.batch !== index + 1 || !Array.isArray(batch.results) || batch.results.length !== 10) {
      throw new Error(`Existing-provider batch ${index + 1} must contain exactly 10 regions.`);
    }
    for (const item of batch.results) {
      if (legacyByRegion.has(item.regionId)) throw new Error(`Duplicate existing-provider region ${item.regionId}.`);
      legacyByRegion.set(item.regionId, item);
    }
  }
  if (legacyByRegion.size !== 80 || ids.some(id => !legacyByRegion.has(id))) {
    throw new Error("Existing-provider batches do not match the same 80 regional representatives.");
  }
  const courseSnapshots = supportingData.courseSnapshots || {};
  const providerSummary = Object.fromEntries(PROVIDERS.map(provider => [provider.id, {
    label: provider.label, regions: 0, successfulRegions: 0, totalNativeRows: 0,
    snowApplicableRegions: 0,
    daylightRows: 0, daylightRowsByLead: Object.fromEntries(LEAD_BUCKETS.map(bucket => [bucket.id, 0])),
    missingPrecipitationMm: 0, missingPrecipitationProbabilityPct: 0,
    missingTemperatureC: 0, missingFeelsLikeC: 0, missingHourlySnowCm: 0,
    dailySnowSummaryDays: 0, dailySnowKnownDays: 0, dailySnowPositiveDays: 0,
    nativeResolutionHours: provider.id === "openWeather" ? 3 : provider.id === "foreca" ? "mixed" : 1,
    regionCoverage: []
  }]));
  const regionRows = [];

  for (const item of all) {
    const legacy = legacyByRegion.get(item.regionId);
    const course = courseSnapshots[item.regionId];
    const sourceData = {
      visualCrossing: course?.sources?.visualCrossing,
      foreca: course?.sources?.foreca,
      weatherApi: legacy?.providers?.weatherApi?.data,
      openWeather: legacy?.providers?.openWeather?.data,
      xweather: item.providers?.xweather?.data,
      worldWeatherOnline: item.providers?.worldWeatherOnline?.data
    };
    const row = { countryCode: item.countryCode, regionId: item.regionId, timezone: item.timezone, providers: {} };
    for (const provider of PROVIDERS) {
      const summary = providerSummary[provider.id];
      summary.regions++;
      const data = sourceData[provider.id];
      const sourceStatus = provider.type === "new"
        ? item.providers?.[provider.id]?.status
        : provider.type === "batch"
          ? legacy?.providers?.[provider.id]?.status
          : data ? "success" : "missing";
      if (sourceStatus !== "success" || !data) {
        row.providers[provider.id] = { status: sourceStatus || "missing", daylightRows: 0 };
        continue;
      }
      summary.successfulRegions++;
      const snowApplicable = item.countryCode === "JP" || item.countryCode === "KR";
      if (snowApplicable) summary.snowApplicableRegions++;
      const hourly = Array.isArray(data.hourly) ? data.hourly : [];
      summary.totalNativeRows += hourly.length;
      const retrieval = data.retrievedAt;
      const timezone = data.timezone || item.timezone || "UTC";
      let daylightRows = 0;
      const seen = new Set();
      for (const raw of hourly) {
        const hour = normalizeRow(provider.id, raw);
        if (!hour.time) continue;
        const valid = localClock(hour.time, timezone);
        if (valid.hour < 9 || valid.hour > 15) continue;
        daylightRows++;
        const key = `${valid.date}T${String(valid.hour).padStart(2, "0")}`;
        if (seen.has(key)) throw new Error(`Duplicate local forecast hour for ${item.regionId} ${provider.id} ${key}.`);
        seen.add(key);
        if (retrieval) {
          const lead = leadHours(retrieval, valid, timezone);
          const bucket = bucketFor(lead);
          if (bucket) summary.daylightRowsByLead[bucket]++;
        }
        for (const [field, counter] of [
          ["precipitationMm", "missingPrecipitationMm"],
          ["precipitationProbabilityPct", "missingPrecipitationProbabilityPct"],
          ["temperatureC", "missingTemperatureC"],
          ["feelsLikeC", "missingFeelsLikeC"]
        ]) if (!finite(hour[field])) summary[counter]++;
        if (snowApplicable && provider.id === "xweather" && !finite(hour.snowCm)) summary.missingHourlySnowCm++;
      }
      summary.daylightRows += daylightRows;
      // Snow is a trip-exclusion signal only for Japan and Korea.
      // Daily totals remain daily totals; they are never treated as hourly values.
      const dailySnow = snowApplicable && Array.isArray(data.dailySummary) ? data.dailySummary : [];
      summary.dailySnowSummaryDays += dailySnow.length;
      for (const day of dailySnow) {
        if (finite(day.totalSnowCm)) {
          summary.dailySnowKnownDays++;
          if (day.totalSnowCm > 0) summary.dailySnowPositiveDays++;
        }
      }
      summary.regionCoverage.push({ regionId: item.regionId, daylightRows, totalNativeRows: hourly.length });
      row.providers[provider.id] = {
        status: "success", daylightRows, totalNativeRows: hourly.length,
        retrievedAt: retrieval || null, nativeResolutionHours: summary.nativeResolutionHours
      };
    }
    regionRows.push(row);
  }

  for (const summary of Object.values(providerSummary)) {
    summary.regionCoverage.sort((a, b) => a.regionId.localeCompare(b.regionId));
  }
  return {
    schemaVersion: 2,
    generatedAt,
    scope: "asia-eight-country-six-provider-daylight-coverage-audit",
    evaluationWindowLocal: "09:00-15:00 inclusive; native source timestamps only; no interpolation",
    snowPolicy: "Snow is evaluated only for JP/KR; any forecast snow signal makes the date unsuitable for trip planning. Daily snow totals are not hourly values.",
    regionCount: all.length,
    countryCounts,
    batchMetadata,
    providers: providerSummary,
    regions: regionRows,
    accuracy: {
      status: "not_evaluated",
      reason: "Matched observed weather is required. Different retrieval cycles and native time resolutions must be aligned before forecast skill is scored.",
      metrics: ["precipitation MAE", "rain-event hit rate", "false-alarm rate", "missed-rain rate", "temperature MAE", "feels-like MAE"]
    }
  };
}

export { LEAD_BUCKETS, COUNTRY_COUNTS };
