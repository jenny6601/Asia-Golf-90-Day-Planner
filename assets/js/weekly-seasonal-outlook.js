/**
 * D17-D45 weekly outlook: EC46 weekly signals conditioned by ERA5 daily normals.
 * Output is a regional weekly tendency summary, never a daily deterministic forecast
 * or a calibrated daily precipitation probability.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const addDays = (date, days) => {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const leadDay = (date, today) =>
  Math.round((Date.parse(date + "T12:00:00Z") - Date.parse(today + "T12:00:00Z")) / 86400000) + 1;
const mean = values => {
  const valid = values.filter(finite);
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
};
const valueAt = (row, path) => path.split(".").reduce((value, key) => value?.[key], row);\nconst weightedMean = (rows, valueKey, weightKey) => {
  const valid = rows.filter(row => finite(valueAt(row, valueKey)));
  if (!valid.length) return null;
  let total = 0, weights = 0;
  for (const row of valid) {
    const weight = finite(valueAt(row, weightKey)) && valueAt(row, weightKey) > 0 ? valueAt(row, weightKey) : 1;
    total += valueAt(row, valueKey) * weight;
    weights += weight;
  }
  return total / weights;
};
function wetDrySignal(efi, anomaly) {
  if (finite(efi) && efi >= 0.5 || finite(anomaly) && anomaly >= 10) return "偏濕訊號";
  if (finite(efi) && efi <= -0.5 || finite(anomaly) && anomaly <= -10) return "偏乾訊號";
  if (finite(efi) || finite(anomaly)) return "接近季節基準／訊號不明顯";
  return "季節訊號不足";
}
function signalFor(weekly, index) {
  const get = key => finite(weekly?.[key]?.[index]) ? weekly[key][index] : null;
  return {
    precipitationEfi: get("precipitation_efi"),
    precipitationAnomaly: get("precipitation_anomaly"),
    precipitationMean: get("precipitation_mean"),
    temperatureAnomaly: get("temperature_2m_anomaly"),
    windMean: get("wind_speed_10m_mean")
  };
}

/**
 * @param {object} seasonalPayload validated payload from fetchCourseSeasonalForecast
 * @param {Array<object>} historicalDays ERA5 same-calendar-date daily normals
 * @param {string} today local YYYY-MM-DD at the representative point
 */
export function buildWeeklySeasonalOutlook(seasonalPayload, historicalDays = [], today) {
  const parsedToday = new Date((today || "") + "T00:00:00Z");
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(today || "") || !Number.isFinite(parsedToday.getTime()) || parsedToday.toISOString().slice(0, 10) !== today) throw new TypeError("today must be a valid YYYY-MM-DD date");
  const weekly = seasonalPayload?.weekly;
  if (!Array.isArray(weekly?.time) || !weekly.time.length) return [];
  const history = new Map((historicalDays || []).map(row => [row.date, row]));
  const periods = [];
  for (let i = 0; i < weekly.time.length; i++) {
    const start = String(weekly.time[i]).slice(0, 10);
    const startLead = leadDay(start, today);
    const nextStart = weekly.time[i + 1] ? String(weekly.time[i + 1]).slice(0, 10) : addDays(start, 7);
    if (startLead > 45 || leadDay(nextStart, today) < 17) continue;
    const end = addDays(start, 6) < nextStart ? addDays(start, 6) : addDays(nextStart, -1);
    const dates = [];
    for (let date = start; date <= end; date = addDays(date, 1)) {
      const lead = leadDay(date, today);
      if (lead >= 17 && lead <= 45) dates.push(date);
    }
    if (!dates.length) continue;
    const rows = dates.map(date => history.get(date)).filter(Boolean);
    const rainFrequency = weightedMean(rows, "rainFrequency", "sampleDays.rain");
    const rainMean = mean(rows.map(row => row.rainMean));
    const highMean = mean(rows.map(row => row.highMean));
    const lowMean = mean(rows.map(row => row.lowMean));
    const rainCoverage = rows.filter(row => finite(row.rainFrequency) || finite(row.rainMean)).length;
    const temperatureCoverage = rows.filter(row => finite(row.highMean) && finite(row.lowMean)).length;
    const signal = signalFor(weekly, i);
    const seasonalFields = Object.values(signal).filter(finite).length;
    periods.push({
      startDate: dates[0],
      endDate: dates[dates.length - 1],
      leadStart: leadDay(dates[0], today),
      leadEnd: leadDay(dates[dates.length - 1], today),
      dayCount: dates.length,
      historical: {
        rainFrequencyPct: finite(rainFrequency) ? Math.round(rainFrequency * 10) / 10 : null,
        meanDailyRainMm: finite(rainMean) ? Math.round(rainMean * 100) / 100 : null,
        highMeanC: finite(highMean) ? Math.round(highMean * 10) / 10 : null,
        lowMeanC: finite(lowMean) ? Math.round(lowMean * 10) / 10 : null,
        availableRainDays: rainCoverage,
        availableTemperatureDays: temperatureCoverage
      },
      seasonal: signal,
      tendency: wetDrySignal(signal.precipitationEfi, signal.precipitationAnomaly),
      coverage: {
        historicalRainPct: Math.round(rainCoverage / dates.length * 100),
        historicalTemperaturePct: Math.round(temperatureCoverage / dates.length * 100),
        seasonalSignalFields: seasonalFields
      },
      interpretation: "EC46 週尺度趨勢搭配 ERA5 歷史同期統計；不是逐日天氣預報或逐日降雨機率"
    });
  }
  return periods;
}
