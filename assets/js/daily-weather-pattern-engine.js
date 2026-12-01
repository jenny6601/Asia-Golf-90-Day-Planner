/**
 * Conservative regional daily weather-pattern layer for D17-D90.
 *
 * Primary comparison is each forecast date against its own 1991-2020
 * calendar-day climate normal. A same-month forecast median is retained only
 * as a compatibility fallback for records without normal evidence.
 *
 * This layer classifies broad anomalies and coherent runs. It never creates
 * daily rain probabilities, rainfall amounts, or deterministic weather codes.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const monthKey = date => typeof date === "string" ? date.slice(0, 7) : null;
const median = values => {
  const sorted = values.filter(finite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

function classifyAnomaly(value, threshold) {
  if (!finite(value)) return "insufficient-evidence";
  if (value >= threshold) return "above-seasonal-background";
  if (value <= -threshold) return "below-seasonal-background";
  return "near-seasonal-background";
}

function describeRun(category, length) {
  if (length < 3) return "short-or-changing-pattern";
  if (category === "above-seasonal-background") return "persistent-wetter-background";
  if (category === "below-seasonal-background") return "persistent-drier-background";
  if (category === "near-seasonal-background") return "persistent-near-normal-background";
  return "insufficient-sequence-evidence";
}

export function buildRegionalDailyWeatherPatterns(records = []) {
  if (!Array.isArray(records)) throw new TypeError("records must be an array");
  const longRows = records.filter(row => Number.isInteger(row?.leadDay) && row.leadDay >= 17 && row.leadDay <= 90);
  const monthFallbacks = new Map();
  for (const row of longRows) {
    const key = monthKey(row.dateLocal);
    if (!key) continue;
    const group = monthFallbacks.get(key) ?? { wet: [], temp: [] };
    const wet = row.weather?.wetDayFrequencyEstimatePct;
    const high = row.weather?.temperatureMaxEstimateC;
    const low = row.weather?.temperatureMinEstimateC;
    if (finite(wet)) group.wet.push(wet);
    if (finite(high) && finite(low)) group.temp.push((high + low) / 2);
    monthFallbacks.set(key, group);
  }
  const fallbackByMonth = new Map([...monthFallbacks].map(([key, group]) => [key, {
    wet: median(group.wet), temperature: median(group.temp)
  }]));

  const output = records.map(row => {
    if (!(Number.isInteger(row?.leadDay) && row.leadDay >= 17 && row.leadDay <= 90)) {
      return { ...row, dailyWeatherPattern: null };
    }
    const weather = row.weather ?? {};
    const normal = row.evidence?.climateNormal ??
      row.evidence?.dailyEstimate?.evidence?.climateNormal ?? null;
    const wet = weather.wetDayFrequencyEstimatePct;
    const high = weather.temperatureMaxEstimateC;
    const low = weather.temperatureMinEstimateC;
    const midpoint = finite(high) && finite(low) ? (high + low) / 2 : null;
    const normalWet = normal?.wetDayFrequencyPct;
    const normalMidpoint = finite(normal?.highMeanC) && finite(normal?.lowMeanC)
      ? (normal.highMeanC + normal.lowMeanC) / 2 : null;
    const fallback = fallbackByMonth.get(monthKey(row.dateLocal)) ?? {};
    const hasDailyNormal = finite(normalWet) || finite(normalMidpoint);
    const wetAnomaly = finite(wet) && finite(normalWet) ? wet - normalWet :
      !hasDailyNormal && finite(wet) && finite(fallback.wet) ? wet - fallback.wet : null;
    const temperatureAnomaly = finite(midpoint) && finite(normalMidpoint)
      ? midpoint - normalMidpoint
      : !hasDailyNormal && finite(midpoint) && finite(fallback.temperature)
        ? midpoint - fallback.temperature : null;
    const wetnessClass = classifyAnomaly(wetAnomaly, 5);
    const temperatureClass = classifyAnomaly(temperatureAnomaly, 1.5);

    return {
      ...row,
      dailyWeatherPattern: {
        version: 2,
        method: hasDailyNormal
          ? "forecast-estimate-versus-same-calendar-day-1991-2020-normal"
          : "same-month-forecast-median-fallback",
        wetDayFrequencyPct: finite(wet) ? Math.round(wet * 10) / 10 : null,
        wetDayFrequencyNormalPct: finite(normalWet) ? Math.round(normalWet * 10) / 10 : null,
        wetDayFrequencyAnomalyPp: finite(wetAnomaly) ? Math.round(wetAnomaly * 10) / 10 : null,
        wetDayFrequencyIsNotDailyRainProbability: true,
        wetnessClass,
        temperatureMidpointC: finite(midpoint) ? Math.round(midpoint * 10) / 10 : null,
        temperatureNormalMidpointC: finite(normalMidpoint) ? Math.round(normalMidpoint * 10) / 10 : null,
        temperatureAnomalyC: finite(temperatureAnomaly) ? Math.round(temperatureAnomaly * 10) / 10 : null,
        temperatureClass,
        sequenceState: "pending",
        confidence: row.confidenceByVariable?.precipitationTendency ??
          row.confidenceByVariable?.wetDayFrequency ?? row.confidenceByVariable?.temperature ?? "very-low",
        analogSequenceUsed: false,
        dailyRainfallAmountGenerated: false,
        dailyRainProbabilityGenerated: false
      }
    };
  });

  let runStart = 0;
  while (runStart < output.length) {
    const current = output[runStart]?.dailyWeatherPattern;
    if (!current) { runStart++; continue; }
    let runEnd = runStart + 1;
    while (runEnd < output.length) {
      const next = output[runEnd]?.dailyWeatherPattern;
      if (!next || next.wetnessClass !== current.wetnessClass ||
          output[runEnd].leadDay !== output[runEnd - 1].leadDay + 1) break;
      runEnd++;
    }
    const runLength = runEnd - runStart;
    const state = describeRun(current.wetnessClass, runLength);
    for (let index = runStart; index < runEnd; index++) {
      const pattern = output[index].dailyWeatherPattern;
      output[index] = {
        ...output[index],
        dailyWeatherPattern: {
          ...pattern,
          sequenceState: state,
          consecutiveDaysInPattern: runLength
        }
      };
    }
    runStart = runEnd;
  }
  return output;
}
