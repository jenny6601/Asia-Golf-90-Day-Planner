/**
 * Daily climate outlook engine for forecast days D17–D90 (day 1 is today).
 *
 * Combines ERA5 same-calendar-day normals with weekly/monthly seasonal anomalies.
 * It deliberately does not claim deterministic daily weather or calibrated rain
 * probabilities. The rainChanceEstimate is a climatological wet-day frequency
 * adjusted by a broad seasonal signal and is labelled as an estimate.
 */
const finite = v => typeof v === "number" && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mean = values => {
  const xs = values.filter(finite);
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
};
const dateLead = (date, today) =>
  Math.round((Date.parse(date + "T12:00:00Z") - Date.parse(today + "T12:00:00Z")) / 86400000);
const addDays = (date, n) => {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const monthKey = date => date.slice(0, 7);

function indexedSignal(section, date) {
  const times = section?.time || [];
  let index = -1;
  for (let i = 0; i < times.length; i++) {
    const key = String(times[i]).slice(0, 10);
    if (key <= date) index = i;
    else break;
  }
  if (index < 0) return null;
  const signalDate = String(times[index]).slice(0, 10);
  const age = Math.floor((Date.parse(date + "T12:00:00Z") - Date.parse(signalDate + "T12:00:00Z")) / 86400000);
  return age >= 0 && age < 7 ? { section, index, signalDate } : null;
}
function monthlySignal(monthly, date) {
  const i = (monthly?.time || []).findIndex(t => String(t).slice(0, 7) === monthKey(date));
  if (i < 0) return null;
  const get = key => finite(monthly?.[key]?.[i]) ? monthly[key][i] : null;
  return {
    precipitationMean: get("precipitation_mean"),
    precipitationAnomaly: get("precipitation_anomaly"),
    temperatureAnomaly: get("temperature_2m_anomaly"),
    temperatureHighAnomaly: get("temperature_max24h_2m_anomaly"),
    temperatureLowAnomaly: get("temperature_min24h_2m_anomaly"),
    windMean: get("wind_speed_10m_mean"),
    windAnomaly: get("wind_speed_10m_anomaly"),
    cloudAnomaly: get("cloud_cover_anomaly"),
    sunshineAnomaly: get("sunshine_duration_anomaly")
  };
}
function shiftMonth(date, offset) {
  const d = new Date(date.slice(0, 7) + "-15T12:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + offset);
  return d.toISOString().slice(0, 10);
}
function interpolatedMonthlySignal(monthly, date) {
  const current = monthlySignal(monthly, date);
  if (!current) return null;
  const dayOfMonth = Number(date.slice(8, 10));
  const useNext = dayOfMonth >= 15;
  const neighborDate = shiftMonth(date, useNext ? 1 : -1);
  const neighbor = monthlySignal(monthly, neighborDate);
  if (!neighbor) return current;
  const anchor = new Date(date.slice(0, 7) + "-15T12:00:00Z").getTime();
  const neighborAnchor = new Date(neighborDate.slice(0, 7) + "-15T12:00:00Z").getTime();
  const target = Date.parse(date + "T12:00:00Z");
  const t = useNext
    ? clamp((target - anchor) / (neighborAnchor - anchor), 0, 1)
    : clamp((target - neighborAnchor) / (anchor - neighborAnchor), 0, 1);
  const keys = ["precipitationMean","precipitationAnomaly","temperatureAnomaly","temperatureHighAnomaly","temperatureLowAnomaly","windMean","windAnomaly","cloudAnomaly","sunshineAnomaly"];
  const result = {};
  for (const key of keys) {
    const a = current[key];
    const b = neighbor[key];
    result[key] = finite(a) && finite(b) ? (useNext ? a + (b - a) * t : b + (a - b) * t) : finite(a) ? a : finite(b) ? b : null;
  }
  return result;
}
function weeklySignal(weekly, date) {
  const hit = indexedSignal(weekly, date);
  if (!hit) return null;
  const get = key => finite(hit.section?.[key]?.[hit.index]) ? hit.section[key][hit.index] : null;
  return {
    signalDate: hit.signalDate,
    precipitationMean: get("precipitation_mean"),
    precipitationAnomaly: get("precipitation_anomaly"),
    precipitationEfi: get("precipitation_efi"),
    wetAnomalyChance: get("precipitation_anomaly_gt0"),
    temperatureAnomaly: get("temperature_2m_anomaly"),
    windMean: get("wind_speed_10m_mean"),
    windAnomaly: get("wind_speed_10m_anomaly")
  };
}
function blendValue(weeklyValue, monthlyValue, weeklyWeight) {
  const hasWeekly = finite(weeklyValue);
  const hasMonthly = finite(monthlyValue);
  if (hasWeekly && hasMonthly) return weeklyValue * weeklyWeight + monthlyValue * (1 - weeklyWeight);
  if (hasWeekly) return weeklyValue;
  if (hasMonthly) return monthlyValue;
  return null;
}
function blendedSeasonalSignal(weekly, monthly, lead) {
  // D17 starts weekly-led; the weekly contribution fades smoothly toward D45.
  const weeklyWeight = clamp(0.8 - ((lead - 17) / 28) * 0.6, 0.2, 0.8);
  return {
    weeklyWeight,
    precipitationMean: blendValue(weekly?.precipitationMean, monthly?.precipitationMean, weeklyWeight),
    precipitationAnomaly: blendValue(weekly?.precipitationAnomaly, monthly?.precipitationAnomaly, weeklyWeight),
    temperatureAnomaly: blendValue(weekly?.temperatureAnomaly, monthly?.temperatureAnomaly, weeklyWeight),
    temperatureHighAnomaly: blendValue(weekly?.temperatureHighAnomaly, monthly?.temperatureHighAnomaly, weeklyWeight),
    temperatureLowAnomaly: blendValue(weekly?.temperatureLowAnomaly, monthly?.temperatureLowAnomaly, weeklyWeight),
    windMean: blendValue(weekly?.windMean, monthly?.windMean, weeklyWeight),
    cloudAnomaly: monthly?.cloudAnomaly ?? null
  };
}
function adjustedWetDayFrequency(basePercent, weekly, blended) {
  if (!finite(basePercent)) return null;
  const base = clamp(basePercent, 1, 99) / 100;
  let logit = Math.log(base / (1 - base));
  let evidence = 0;
  const weeklyWeight = finite(blended?.weeklyWeight) ? blended.weeklyWeight : 0;
  if (finite(weekly?.precipitationEfi)) {
    logit += clamp(weekly.precipitationEfi, -1, 1) * 0.85 * weeklyWeight;
    evidence++;
  }
  if (finite(weekly?.wetAnomalyChance)) {
    logit += clamp((weekly.wetAnomalyChance - 50) / 50, -1, 1) * 0.35 * weeklyWeight;
    evidence++;
  }
  if (finite(blended?.precipitationMean) && finite(blended?.precipitationAnomaly)) {
    const baseline = blended.precipitationMean - blended.precipitationAnomaly;
    if (baseline > 0) {
      const ratio = clamp(blended.precipitationMean / baseline, 0.5, 2);
      logit += clamp(Math.log(ratio), -0.65, 0.65) * 0.75;
      evidence++;
    }
  }
  const adjusted = 100 / (1 + Math.exp(-logit));
  return { value: Math.round(clamp(adjusted, 1, 99)), evidence };
}
function seasonalRainMultiplier(blended) {
  const forecast = blended?.precipitationMean;
  const anomaly = blended?.precipitationAnomaly;
  if (!finite(forecast) || !finite(anomaly)) return { value: 1, available: false };
  const baseline = forecast - anomaly;
  if (!(baseline > 0)) return { value: 1, available: false };
  return { value: clamp(forecast / baseline, 0.45, 1.9), available: true };
}
function weatherType(rainFrequency, dailyRainMm, wetDayRainMm, rainP90, cloudAnomaly) {
  if (!finite(rainFrequency) || !finite(dailyRainMm)) {
    return { label: "歷史氣候參考", code: null, frequencyBand: "unknown", amountBand: "unknown", consistency: "資料不足" };
  }
  const frequencyBand = rainFrequency >= 55 ? "high" : rainFrequency >= 28 ? "medium" : "low";
  const amountBand = dailyRainMm >= 3 ? "high" : dailyRainMm >= 1 ? "medium" : "low";
  const consistency = frequencyBand === "high" && amountBand === "low"
    ? "雨日偏多，但平均日雨量偏少"
    : frequencyBand === "low" && amountBand === "high"
    ? "雨日較少，但平均日雨量偏高"
    : frequencyBand === "high" && amountBand === "high"
    ? "雨日與雨量均偏高"
    : frequencyBand === "low" && amountBand === "low"
    ? "雨日與雨量均偏低"
    : "雨日頻率與雨量大致相稱";
  if (rainFrequency >= 55 && dailyRainMm < 1) {
    return { label: "多雲，雨日偏多但雨量較少", code: 3, frequencyBand, amountBand, consistency };
  }
  if (rainFrequency >= 55 && dailyRainMm >= 3) {
    return { label: "多雲，降雨風險偏高", code: 61, frequencyBand, amountBand, consistency };
  }
  if (rainFrequency >= 45 && dailyRainMm >= 1) {
    return { label: "多雲，較常有雨", code: dailyRainMm >= 2 ? 61 : 3, frequencyBand, amountBand, consistency };
  }
  if (rainFrequency < 30 && finite(rainP90) && rainP90 >= 10) {
    return { label: "整體偏乾，仍須留意偶發較大雨量", code: 2, frequencyBand, amountBand, consistency };
  }
  if (rainFrequency >= 28) {
    return { label: "晴時多雲，偶有雨", code: 2, frequencyBand, amountBand, consistency };
  }
  if (finite(cloudAnomaly) && cloudAnomaly >= 10) {
    return { label: "多雲偏乾", code: 3, frequencyBand, amountBand, consistency };
  }
  return { label: "相對乾燥／晴時多雲", code: 1, frequencyBand, amountBand, consistency };
}
function confidence(sampleYears, seasonalEvidence, hasTemperature, hasRain) {
  // This is an evidence-completeness index, not forecast skill or a probability.
  // Keep the score below the high-confidence range and distinguish weekly-led
  // D17-D45 evidence from monthly-only D46-D90 evidence.
  const coverage = clamp(sampleYears / 30, 0, 1);
  const score = Math.round(15 + coverage * 25 + Math.min(3, seasonalEvidence) * 6 + (hasTemperature ? 5 : 0) + (hasRain ? 4 : 0));
  const label = score >= 62 ? "中低" : score >= 50 ? "偏低" : sampleYears >= 5 ? "低" : "資料不足";
  return { score: clamp(score, 0, 67), label };
}

/**
 * Returns one record for each requested date in D17–D90, counting today as D1.
 * Historical input is expected to come from fetchCourseHistoricalWeekNormals().
 */
export function buildDailyClimateOutlook(seasonalPayload, historicalDays = [], today, days = 90) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today || "")) throw new TypeError("today must be YYYY-MM-DD");
  if (!Number.isInteger(days) || days < 17 || days > 120) throw new TypeError("days must be between 17 and 120");
  const history = new Map((historicalDays || []).map(row => [row.date, row]));
  const weekly = seasonalPayload?.weekly || null;
  const monthly = seasonalPayload?.monthly || null;
  const output = [];
  for (let day = 17; day <= Math.min(days, 90); day++) {
    const lead = day - 1;
    const date = addDays(today, lead);
    const h = history.get(date) || {};
    const w = lead <= 44 ? weeklySignal(weekly, date) : null;
    const m = day >= 46 ? interpolatedMonthlySignal(monthly, date) : monthlySignal(monthly, date);
    const samples = finite(h.sampleYears) ? h.sampleYears : 0;
    const rainSamples = finite(h.rainSampleYears) ? h.rainSampleYears : samples;
    const tempSamples = finite(h.temperatureSampleYears) ? h.temperatureSampleYears : samples;
    const blended = day <= 45 ? blendedSeasonalSignal(w, m, lead) : blendedSeasonalSignal(null, m, lead);
    const rainSignal = adjustedWetDayFrequency(h.rainFrequency, w, blended);
    const multiplier = seasonalRainMultiplier(blended);
    const tempAnomaly = blended.temperatureAnomaly;
    // D46-D90 has dedicated SEAS5 24-hour maximum/minimum temperature anomalies.
    // Keep the established shared 2 m anomaly for D17-D45 and fall back to it
    // whenever either dedicated monthly field is unavailable.
    const highTempAnomaly = day >= 46 && finite(blended.temperatureHighAnomaly)
      ? blended.temperatureHighAnomaly : tempAnomaly;
    const lowTempAnomaly = day >= 46 && finite(blended.temperatureLowAnomaly)
      ? blended.temperatureLowAnomaly : tempAnomaly;
    const highTemperatureOffset = finite(highTempAnomaly) ? clamp(highTempAnomaly, -2.5, 2.5) : 0;
    const lowTemperatureOffset = finite(lowTempAnomaly) ? clamp(lowTempAnomaly, -2.5, 2.5) : 0;
    const high = finite(h.highMean) ? h.highMean + highTemperatureOffset : null;
    const low = finite(h.lowMean) ? h.lowMean + lowTemperatureOffset : null;
    // ERA5 P90/P10 are historical climatology references, not forecast intervals.
    // The 80-region adapter provides a 31-day average of daily percentile values.
    const historicalHighP90 = finite(h.highP90) ? h.highP90 : null;
    const historicalLowP10 = finite(h.lowP10) ? h.lowP10 : null;
    const feelsLikeMin = finite(h.feelsLikeMinMeanC) ? h.feelsLikeMinMeanC + lowTemperatureOffset : null;
    const feelsLikeMax = finite(h.feelsLikeMaxMeanC) ? h.feelsLikeMaxMeanC + highTemperatureOffset : null;
    const rainChance = rainSignal?.value ?? null;
    const rainMean = finite(h.rainMean) ? h.rainMean : null;
    const rainEstimate = finite(rainMean) ? Math.max(0, rainMean * multiplier.value) : null;
    const wetDayRainEstimate = finite(rainEstimate) && finite(rainChance) && rainChance > 0
      ? rainEstimate / (rainChance / 100) : null;
    // Use the stored daily climatological percentiles as asymmetric historical
    // reference bounds. The same seasonal temperature offset is applied to the
    // mean and percentile values; no standard deviation is inferred or invented.
    const adjustedHighP90 = finite(historicalHighP90) ? historicalHighP90 + highTemperatureOffset : null;
    const adjustedLowP10 = finite(historicalLowP10) ? historicalLowP10 + lowTemperatureOffset : null;
    const highRange = finite(high) && finite(adjustedHighP90) && adjustedHighP90 >= high ? {
      low: Math.round(high * 10) / 10,
      high: Math.round(adjustedHighP90 * 10) / 10
    } : null;
    const lowRange = finite(low) && finite(adjustedLowP10) && adjustedLowP10 <= low ? {
      low: Math.round(adjustedLowP10 * 10) / 10,
      high: Math.round(low * 10) / 10
    } : null;
    const historicalRainP10 = finite(h.rainP10) ? h.rainP10 : finite(h.rainMin) ? h.rainMin : null;
    const historicalRainP90 = finite(h.rainP90) ? h.rainP90 : finite(h.rainMax) ? h.rainMax : null;
    const adjustedRainP10 = finite(historicalRainP10) ? Math.max(0, historicalRainP10 * multiplier.value) : null;
    const adjustedRainP90 = finite(historicalRainP90) ? Math.max(0, historicalRainP90 * multiplier.value) : null;
    const windMean = blended.windMean;
    const weather = weatherType(rainChance, rainEstimate, wetDayRainEstimate, adjustedRainP90, m?.cloudAnomaly);
    const seasonalEvidence = (w ? Object.values(w).filter(finite).length : 0) + (m ? Object.entries(m).filter(([key, value]) => finite(value) && !["temperatureHighAnomaly", "temperatureLowAnomaly"].includes(key)).length : 0);
    const confidenceSeasonalEvidence = Math.min(3, Math.ceil(seasonalEvidence / 3));
    const quality = confidence(Math.min(rainSamples, tempSamples), confidenceSeasonalEvidence, finite(high) && finite(low), finite(rainChance) && finite(rainEstimate));
    const hasHistory = samples > 0 || rainSamples > 0 || tempSamples > 0;
    const hasSeasonalSignal = seasonalEvidence > 0;
    const sourceType = hasHistory && hasSeasonalSignal
      ? "seasonal-plus-historical-estimate"
      : hasHistory ? "historical-climate-reference"
      : hasSeasonalSignal ? "seasonal-signal-without-daily-baseline"
      : "insufficient-data";
    const sourceLabel = sourceType === "seasonal-plus-historical-estimate"
      ? "歷史同期統計＋季節模式訊號估計"
      : sourceType === "historical-climate-reference"
      ? "僅有歷史同期統計（未取得有效季節訊號）"
      : sourceType === "seasonal-signal-without-daily-baseline"
      ? "僅有季節模式訊號（缺歷史逐日基準）"
      : "資料不足";
    const fieldQuality = {
      temperature: finite(high) && finite(low) ? (hasHistory && day >= 46 && finite(blended.temperatureHighAnomaly) && finite(blended.temperatureLowAnomaly) ? "historical-plus-separate-monthly-extrema-adjustment" : hasHistory ? "historical-plus-seasonal-adjustment" : "seasonal-signal-only") : "missing",
      rainfallFrequency: finite(rainChance) ? (hasHistory && hasSeasonalSignal ? "historical-adjusted-by-seasonal-signal" : hasHistory ? "historical-frequency-only" : "missing") : "missing",
      rainfallAmount: finite(rainEstimate) ? (finite(rainMean) && multiplier.available ? "historical-amount-adjusted-by-seasonal-signal" : finite(rainMean) ? "historical-average-only" : "missing") : "missing",
      wind: finite(windMean) ? "seasonal-model" : "missing",
      feelsLike: finite(feelsLikeMin) && finite(feelsLikeMax) ? "historical-apparent-temperature-plus-seasonal-temperature-adjustment" : "missing"
    };
    output.push({
      date, lead: day, band: day <= 45 ? "D17–D45" : "D46–D90",
      highEstimate: finite(high) ? Math.round(high * 10) / 10 : null,
      lowEstimate: finite(low) ? Math.round(low * 10) / 10 : null,
      feelsLikeMinEstimateC: finite(feelsLikeMin) ? Math.round(feelsLikeMin * 10) / 10 : null,
      feelsLikeMaxEstimateC: finite(feelsLikeMax) ? Math.round(feelsLikeMax * 10) / 10 : null,
      rainEstimate: finite(rainEstimate) ? Math.round(rainEstimate * 10) / 10 : null,
      rainChanceEstimate: rainChance,
      rainChanceLabel: "歷史雨日頻率經季節訊號調整（非逐日降雨機率）",
      rainAmountBand: weather.amountBand,
      rainFrequencyBand: weather.frequencyBand,
      wetDayRainEstimate: finite(wetDayRainEstimate) ? Math.round(wetDayRainEstimate * 10) / 10 : null,
      rainP10Estimate: finite(adjustedRainP10) ? Math.round(adjustedRainP10 * 10) / 10 : null,
      rainP90Estimate: finite(adjustedRainP90) ? Math.round(adjustedRainP90 * 10) / 10 : null,
      temperatureUncertainty: {
        high: highRange, low: lowRange,
        wideningFactor: 1,
        method: "asymmetric-historical-percentile-reference-not-probabilistic-forecast-interval",
        referencePeriod: "1991-2020"
      },
      temperatureHistoricalReference: {
        highP90: historicalHighP90,
        lowP10: historicalLowP10,
        referencePeriod: "1991-2020",
        method: "31-day-average-of-daily-era5-climatological-percentiles-not-forecast-interval"
      },
      rainConsistency: weather.consistency,
      windMeanEstimate: windMean,
      weather: weather.label, code: weather.code,
      historical: {
        sampleYears: samples, rainSampleYears: rainSamples, temperatureSampleYears: tempSamples,
        rainFrequency: finite(h.rainFrequency) ? h.rainFrequency : null,
        rainMean, rainP10: finite(h.rainP10) ? h.rainP10 : finite(h.rainMin) ? h.rainMin : null,
        rainP90: finite(h.rainP90) ? h.rainP90 : finite(h.rainMax) ? h.rainMax : null,
        highMean: finite(h.highMean) ? h.highMean : null, lowMean: finite(h.lowMean) ? h.lowMean : null,
        highP90: historicalHighP90, lowP10: historicalLowP10,
        snowfallMeanCm: finite(h.snowfallMeanCm) ? h.snowfallMeanCm : null,
        snowfallDayFrequency: finite(h.snowfallDayFrequency) ? h.snowfallDayFrequency : null,
        feelsLikeMinMeanC: finite(h.feelsLikeMinMeanC) ? h.feelsLikeMinMeanC : null,
        feelsLikeMaxMeanC: finite(h.feelsLikeMaxMeanC) ? h.feelsLikeMaxMeanC : null,
        highStd: finite(h.highStd) ? h.highStd : null, lowStd: finite(h.lowStd) ? h.lowStd : null
      },
      seasonal: {
        weeklyDate: w?.signalDate || null, precipitationEfi: finite(w?.precipitationEfi) ? w.precipitationEfi : null,
        precipitationAnomaly: finite(blended.precipitationAnomaly) ? blended.precipitationAnomaly : null,
        temperatureAnomaly: finite(tempAnomaly) ? tempAnomaly : null,
        temperatureHighAnomaly: day >= 46 && finite(blended.temperatureHighAnomaly) ? blended.temperatureHighAnomaly : null,
        temperatureLowAnomaly: day >= 46 && finite(blended.temperatureLowAnomaly) ? blended.temperatureLowAnomaly : null,
        temperatureAdjustmentMethod: day >= 46 && finite(blended.temperatureHighAnomaly) && finite(blended.temperatureLowAnomaly)
          ? "separate-monthly-24h-high-low-anomalies" : "shared-2m-temperature-anomaly",
        rainMultiplier: multiplier.value, rainMultiplierAvailable: multiplier.available,
        weeklyWeight: day <= 45 && w ? blended.weeklyWeight : 0,
        evidenceCount: seasonalEvidence
      },
      confidence: quality.label, confidenceScore: quality.score,
      confidenceNote: sourceType === "seasonal-plus-historical-estimate"
        ? "使用 ERA5 歷史同期樣本與可用週／月季節訊號調整；屬長期趨勢估計，不是逐日確定性預報"
        : sourceType === "historical-climate-reference"
        ? "僅使用 ERA5 歷史同期樣本；未取得可用季節訊號，不應解讀為未來天氣預報"
        : sourceType === "seasonal-signal-without-daily-baseline"
        ? "只有季節模式訊號，缺少歷史逐日基準；不產生具體逐日氣象數值"
        : "缺少足夠歷史樣本與季節訊號，不能形成可靠逐日估計",
      confidenceScoreMeaning: "資料來源與樣本覆蓋指標，不代表經驗證的逐日預報準確率",
      sourceType, sourceLabel, fieldQuality,
      seasonalEvidenceCount: seasonalEvidence,
      historicalSampleYears: samples,
      historicalRainSampleYears: rainSamples,
      historicalTemperatureSampleYears: tempSamples,
      rainProbability: null
    });
  }
  return output;
}
