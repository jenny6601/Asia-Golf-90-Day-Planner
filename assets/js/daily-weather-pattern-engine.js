/**
 * Conservative regional daily weather-pattern layer for D17-D90.
 *
 * It exposes date-to-date differences already present in the regional
 * calendar-day climate normals, conditioned by the existing broad forecast
 * signals. It classifies relative wet/dry and warm/cool background patterns
 * and identifies multi-day runs. It does NOT synthesize daily rain events,
 * rainfall amounts, daily rain probabilities, or deterministic weather codes.
 *
 * This first version is not an analog-year sequence model: the stored input
 * contains calendar-day normals, not the underlying historical daily sequences.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const monthKey = date => typeof date === "string" ? date.slice(0, 7) : null;
const median = values => {
  const sorted = values.filter(finite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

function classifyRelative(value, baseline, threshold) {
  if (!finite(value) || !finite(baseline)) return "insufficient-evidence";
  if (value >= baseline + threshold) return "above-seasonal-background";
  if (value <= baseline - threshold) return "below-seasonal-background";
  return "near-seasonal-background";
}

function describeRun(category, length) {
  if (length < 3) return "short-or-changing-pattern";
  if (category === "above-seasonal-background") return "persistent-wetter-background";
  if (category === "below-seasonal-background") return "persistent-drier-background";
  if (category === "near-seasonal-background") return "persistent-near-normal-background";
  return "insufficient-sequence-evidence";
}

/**
 * Add conservative daily pattern metadata to a single region's chronological
 * records. Monthly medians prevent the normal seasonal wet/dry cycle from
 * being mistaken for a forecast anomaly.
 */
export function buildRegionalDailyWeatherPatterns(records = []) {
  if (!Array.isArray(records)) throw new TypeError("records must be an array");
  const longRows = records.filter(row => Number.isInteger(row?.leadDay) && row.leadDay >= 17 && row.leadDay <= 90);
  const monthBaselines = new Map();
  for (const row of longRows) {
    const key = monthKey(row.dateLocal);
    if (!key) continue;
    const group = monthBaselines.get(key) ?? { wet: [], temp: [] };
    const wet = row.weather?.wetDayFrequencyEstimatePct;
    const high = row.weather?.temperatureMaxEstimateC;
    const low = row.weather?.temperatureMinEstimateC;
    if (finite(wet)) group.wet.push(wet);
    if (finite(high) && finite(low)) group.temp.push((high + low) / 2);
    monthBaselines.set(key, group);
  }
  const baselines = new Map([...monthBaselines].map(([key, group]) => [key, {
    wetMedianPct: median(group.wet),
    temperatureMedianC: median(group.temp)
  }]));

  const preliminary = records.map(row => {
    if (!(Number.isInteger(row?.leadDay) && row.leadDay >= 17 && row.leadDay <= 90)) {
      return { ...row, dailyWeatherPattern: null };
    }
    const baseline = baselines.get(monthKey(row.dateLocal)) ?? {};
    const wet = row.weather?.wetDayFrequencyEstimatePct;
    const high = row.weather?.temperatureMaxEstimateC;
    const low = row.weather?.temperatureMinEstimateC;
    const midpoint = finite(high) && finite(low) ? (high + low) / 2 : null;
    const wetnessClass = classifyRelative(wet, baseline.wetMedianPct, 8);
    const temperatureClass = classifyRelative(midpoint, baseline.temperatureMedianC, 1.5);
    return {
      ...row,
      dailyWeatherPattern: {
        version: 1,
        method: "calendar-day-climate-normal-relative-to-same-month-plus-existing-broad-signal",
        wetDayFrequencyPct: finite(wet) ? Math.round(wet * 10) / 10 : null,
        wetDayFrequencyIsNotDailyRainProbability: true,
        wetnessClass,
        temperatureMidpointC: finite(midpoint) ? Math.round(midpoint * 10) / 10 : null,
        temperatureClass,
        sequenceState: "pending",
        confidence: row.confidenceByVariable?.precipitationTendency ??
          row.confidenceByVariable?.wetDayFrequency ?? "very-low",
        analogSequenceUsed: false,
        dailyRainfallAmountGenerated: false,
        dailyRainProbabilityGenerated: false
      }
    };
  });

  let runStart = 0;
  while (runStart < preliminary.length) {
    const current = preliminary[runStart]?.dailyWeatherPattern;
    if (!current) { runStart++; continue; }
    let runEnd = runStart + 1;
    while (runEnd < preliminary.length) {
      const next = preliminary[runEnd]?.dailyWeatherPattern;
      if (!next || next.wetnessClass !== current.wetnessClass ||
          preliminary[runEnd].leadDay !== preliminary[runEnd - 1].leadDay + 1) break;
      runEnd++;
    }
    const runLength = runEnd - runStart;
    const state = describeRun(current.wetnessClass, runLength);
    for (let index = runStart; index < runEnd; index++) {
      const pattern = preliminary[index].dailyWeatherPattern;
      if (pattern) preliminary[index] = {
        ...preliminary[index],
        dailyWeatherPattern: {
          ...pattern,
          sequenceState: state,
          consecutiveDaysInPattern: runLength
        }
      };
    }
    runStart = runEnd;
  }
  return preliminary;
}
