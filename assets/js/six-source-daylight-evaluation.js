const COUNTRY_COUNTS = { JP: 37, KR: 6, CN: 7, VN: 6, TH: 7, MY: 8, SG: 1, ID: 8 };
const PROVIDERS = [
  { id: "xweather", label: "Xweather" },
  { id: "worldWeatherOnline", label: "World Weather Online" }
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
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):/.exec(iso || "");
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

export function buildSixSourceDaylightEvaluation(batchFiles, generatedAt = new Date().toISOString()) {
  if (!Array.isArray(batchFiles) || batchFiles.length !== 8) throw new Error("Expected exactly eight batch files.");
  const all = [];
  const batchMetadata = [];
  for (let index = 0; index < batchFiles.length; index++) {
    const data = batchFiles[index];
    const expectedBatch = index + 1;
    if (data?.batch !== expectedBatch || !Array.isArray(data.results) || data.results.length !== 10) {
      throw new Error(`Batch ${expectedBatch} must contain exactly 10 regions.`);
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

  const providerSummary = Object.fromEntries(PROVIDERS.map(provider => [provider.id, {
    label: provider.label, regions: 0, successfulRegions: 0, totalHourlyRows: 0,
    daylightRows: 0, daylightRowsByLead: Object.fromEntries(LEAD_BUCKETS.map(bucket => [bucket.id, 0])),
    missingPrecipitationMm: 0, missingPrecipitationProbabilityPct: 0,
    missingTemperatureC: 0, missingFeelsLikeC: 0, missingHourlySnowCm: 0,
    dailySnowSummaryDays: 0, dailySnowKnownDays: 0, dailySnowPositiveDays: 0,
    regionCoverage: []
  }]));
  const regionRows = [];

  for (const item of all) {
    const row = { countryCode: item.countryCode, regionId: item.regionId, timezone: item.timezone, providers: {} };
    for (const provider of PROVIDERS) {
      const summary = providerSummary[provider.id];
      summary.regions++;
      const result = item.providers?.[provider.id];
      if (result?.status !== "success" || !result.data) {
        row.providers[provider.id] = { status: result?.status || "missing", daylightRows: 0 };
        continue;
      }
      summary.successfulRegions++;
      const data = result.data;
      const hourly = Array.isArray(data.hourly) ? data.hourly : [];
      summary.totalHourlyRows += hourly.length;
      const retrieval = data.retrievedAt;
      const timezone = data.timezone || item.timezone || "UTC";
      let daylightRows = 0;
      const seen = new Set();
      for (const hour of hourly) {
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
          ["feelsLikeC", "missingFeelsLikeC"],
          ["snowCm", "missingHourlySnowCm"]
        ]) if (!finite(hour[field])) summary[counter]++;
      }
      summary.daylightRows += daylightRows;
      const dailySnow = Array.isArray(data.dailySummary) ? data.dailySummary : [];
      summary.dailySnowSummaryDays += dailySnow.length;
      for (const day of dailySnow) {
        if (finite(day.totalSnowCm)) {
          summary.dailySnowKnownDays++;
          if (day.totalSnowCm > 0) summary.dailySnowPositiveDays++;
        }
      }
      summary.regionCoverage.push({ regionId: item.regionId, daylightRows, totalHourlyRows: hourly.length });
      row.providers[provider.id] = { status: "success", daylightRows, totalHourlyRows: hourly.length, dailySnowSummaryDays: dailySnow.length };
    }
    regionRows.push(row);
  }

  for (const summary of Object.values(providerSummary)) {
    summary.daylightRowsByLead = Object.fromEntries(Object.entries(summary.daylightRowsByLead).map(([key, count]) => [key, count]));
    summary.regionCoverage.sort((a, b) => a.regionId.localeCompare(b.regionId));
  }
  return {
    schemaVersion: 1,
    generatedAt,
    scope: "asia-eight-country-six-source-daylight-coverage-audit",
    evaluationWindowLocal: "09:00-15:00 inclusive",
    regionCount: all.length,
    countryCounts,
    batchMetadata,
    providers: providerSummary,
    regions: regionRows,
    accuracy: {
      status: "not_evaluated",
      reason: "Matched observed weather is required. Forecast-to-forecast spread and successful API retrieval are not accuracy measurements.",
      metrics: ["precipitation MAE", "rain-event hit rate", "false-alarm rate", "missed-rain rate", "temperature MAE", "feels-like MAE"]
    }
  };
}

export { LEAD_BUCKETS, COUNTRY_COUNTS };
