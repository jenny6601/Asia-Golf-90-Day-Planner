/**
 * D46-D90 monthly outlook: SEAS5 monthly diagnostics conditioned by ERA5 normals.
 * Monthly model signals are reported as regional tendencies, never daily forecasts.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const addDays = (date, days) => {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const leadDay = (date, today) =>
  Math.round((Date.parse(date + "T12:00:00Z") - Date.parse(today + "T12:00:00Z")) / 86400000) + 1;
const monthStart = date => date.slice(0, 7) + "-01";
const nextMonth = date => {
  const d = new Date(date.slice(0, 7) + "-01T12:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
};
const mean = values => {
  const valid = values.filter(finite);
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
};
const valueAt = (row, path) => path.split(".").reduce((value, key) => value?.[key], row);
const weightedMean = (rows, key, weightKey) => {
  const valid = rows.filter(row => finite(valueAt(row, key)));
  if (!valid.length) return null;
  let total = 0, weights = 0;
  for (const row of valid) {
    const weight = finite(valueAt(row, weightKey)) && valueAt(row, weightKey) > 0 ? valueAt(row, weightKey) : 1;
    total += valueAt(row, key) * weight;
    weights += weight;
  }
  return total / weights;
};
function monthlyTendency(precipitationAnomaly, precipitationMean) {
  if (!finite(precipitationAnomaly)) return "季節訊號不足";
  if (precipitationAnomaly > 0) return "偏濕訊號";
  if (precipitationAnomaly < 0) return "偏乾訊號";
  if (finite(precipitationMean)) return "接近季節基準／訊號不明顯";
  return "季節訊號不足";
}
function monthlySignal(monthly, index) {
  const get = key => finite(monthly?.[key]?.[index]) ? monthly[key][index] : null;
  return {
    precipitationMean: get("precipitation_mean"),
    precipitationAnomaly: get("precipitation_anomaly"),
    temperatureAnomaly: get("temperature_2m_anomaly"),
    cloudCoverAnomaly: get("cloud_cover_anomaly"),
    sunshineAnomaly: get("sunshine_duration_anomaly")
  };
}

/**
 * @param {object} seasonalPayload validated payload from fetchCourseSeasonalForecast
 * @param {Array<object>} historicalDays ERA5 same-calendar-date daily normals
 * @param {string} today local YYYY-MM-DD at the representative point
 */
export function buildMonthlySeasonalOutlook(seasonalPayload, historicalDays = [], today) {
  const parsedToday = new Date((today || "") + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today || "") || !Number.isFinite(parsedToday.getTime()) || parsedToday.toISOString().slice(0, 10) !== today) {
    throw new TypeError("today must be a valid YYYY-MM-DD date");
  }
  const monthly = seasonalPayload?.monthly;
  if (!Array.isArray(monthly?.time) || !monthly.time.length) return [];
  const history = new Map((historicalDays || []).map(row => [row.date, row]));
  const output = [];
  for (let i = 0; i < monthly.time.length; i++) {
    const modelMonth = String(monthly.time[i]).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(modelMonth)) continue;
    const start = modelMonth + "-01";
    const endExclusive = nextMonth(start);
    const monthDates = [];
    for (let date = start; date < endExclusive; date = addDays(date, 1)) {
      const lead = leadDay(date, today);
      if (lead >= 46 && lead <= 90) monthDates.push(date);
    }
    if (!monthDates.length) continue;
    const rows = monthDates.map(date => history.get(date)).filter(Boolean);
    const signal = monthlySignal(monthly, i);
    const rainFrequency = weightedMean(rows, "rainFrequency", "sampleDays.rain");
    const rainMean = mean(rows.map(row => row.rainMean));
    const highMean = mean(rows.map(row => row.highMean));
    const lowMean = mean(rows.map(row => row.lowMean));
    const rainCoverage = rows.filter(row => finite(row.rainFrequency) || finite(row.rainMean)).length;
    const temperatureCoverage = rows.filter(row => finite(row.highMean) && finite(row.lowMean)).length;
    output.push({
      month: modelMonth,
      startDate: monthDates[0],
      endDate: monthDates[monthDates.length - 1],
      leadStart: leadDay(monthDates[0], today),
      leadEnd: leadDay(monthDates[monthDates.length - 1], today),
      dayCount: monthDates.length,
      historical: {
        rainFrequencyPct: finite(rainFrequency) ? Math.round(rainFrequency * 10) / 10 : null,
        meanDailyRainMm: finite(rainMean) ? Math.round(rainMean * 100) / 100 : null,
        highMeanC: finite(highMean) ? Math.round(highMean * 10) / 10 : null,
        lowMeanC: finite(lowMean) ? Math.round(lowMean * 10) / 10 : null,
        availableRainDays: rainCoverage,
        availableTemperatureDays: temperatureCoverage
      },
      seasonal: signal,
      tendency: monthlyTendency(signal.precipitationAnomaly, signal.precipitationMean),
      coverage: {
        historicalRainPct: Math.round(rainCoverage / monthDates.length * 100),
        historicalTemperaturePct: Math.round(temperatureCoverage / monthDates.length * 100),
        seasonalSignalFields: Object.values(signal).filter(finite).length
      },
      interpretation: "SEAS5 月尺度趨勢搭配 ERA5 歷史同期統計；不是逐日天氣預報或逐日降雨機率"
    });
  }
  return output;
}
