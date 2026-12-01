/**
 * Build a compact 09:00-15:00 local-time daily feed from the existing
 * Visual Crossing and Foreca course cache. Provider values remain separately
 * visible in evidence; the planning summary is a simple mean across available
 * provider summaries, not a claim of calibrated ensemble skill.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const localDateTime = value => {
  if (typeof value !== "string") return null;
  const match = value.match(/^(\\d{4}-\\d{2}-\\d{2})T(\\d{2}):/);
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

export function buildNineToFifteenDailyRows(snapshot, referenceDate, horizonDays = 16) {
  if (!snapshot || typeof snapshot !== "object" || !snapshot.sources) {
    return { rows: {}, coverage: { availableDays: 0, expectedDays: horizonDays } };
  }
  if (!Number.isInteger(horizonDays) || horizonDays < 1 || horizonDays > 16) {
    throw new RangeError("horizonDays must be 1..16");
  }
  const sources = snapshot.sources;
  const rows = {};
  for (let offset = 0; offset < horizonDays; offset++) {
    const date = addDays(referenceDate, offset);
    const providerSummaries = {};
    for (const [key, source] of Object.entries(sources)) {
      const summary = summarizeProviderHours(source?.hourly, date);
      if (summary) providerSummaries[key] = summary;
    }
    const summaries = Object.values(providerSummaries);
    if (!summaries.length) continue;
    const meanFields = key => mean(summaries.map(row => row[key]));
    const allHourly = Object.entries(providerSummaries).flatMap(([provider, summary]) =>
      summary.hourly.map(hour => ({ provider, ...hour }))
    );
    rows[date] = {
      temperatureMinEstimateC: meanFields("temperatureMinEstimateC"),
      temperatureMaxEstimateC: meanFields("temperatureMaxEstimateC"),
      feelsLikeMinEstimateC: meanFields("feelsLikeMinEstimateC"),
      feelsLikeMaxEstimateC: meanFields("feelsLikeMaxEstimateC"),
      precipitationAmountEstimateMm: meanFields("precipitationAmountEstimateMm"),
      rainProbabilityPct: meanFields("rainProbabilityPct"),
      weatherTendency: mode(summaries.map(row => row.weatherTendency)),
      playWindow: { localStart: "09:00", localEnd: "15:00", hourly: allHourly },
      sourceContribution: Object.fromEntries(Object.entries(providerSummaries).map(([provider, summary]) =>
        [provider, { providerHourCount: summary.providerHourCount }]
      )),
      sourceCount: summaries.length
    };
  }
  return {
    rows,
    coverage: {
      availableDays: Object.keys(rows).length,
      expectedDays: horizonDays,
      providerCounts: Object.keys(sources).reduce((acc, provider) => {
        acc[provider] = Object.values(rows).filter(row => row.sourceContribution?.[provider]).length;
        return acc;
      }, {})
    }
  };
}
