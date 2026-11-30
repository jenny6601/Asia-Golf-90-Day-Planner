/**
 * Shared weather window for all 80 regional golf forecasts.
 * Local daytime window: 09:00 inclusive to 15:00 exclusive.
 * Foreca precipitation remains 3-hour interval accumulation; totals are
 * reported only when intervals exactly tile the requested local window.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const hourOf = timestamp => {
  if (typeof timestamp !== "string") return null;
  const match = timestamp.match(/T(\d{2}):\d{2}/);
  return match ? Number(match[1]) : null;
};
const localDateTime = (date, hour) => Date.UTC(
  Number(date.slice(0,4)), Number(date.slice(5,7))-1, Number(date.slice(8,10)), hour
);

export function selectDaytimeHourly(records, {startHour = 9, endHour = 15} = {}) {
  if (!Array.isArray(records)) throw new TypeError("records must be an array");
  if (!Number.isInteger(startHour) || !Number.isInteger(endHour) || startHour < 0 || endHour > 24 || startHour >= endHour) {
    throw new RangeError("Invalid daytime window");
  }
  return records.filter(record => {
    const hour = hourOf(record?.time);
    return hour !== null && hour >= startHour && hour < endHour;
  });
}

export function summarizeForecaThreeHourlyDaytime(records, {date, startHour = 9, endHour = 15} = {}) {
  if (!Array.isArray(records)) throw new TypeError("records must be an array");
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new TypeError("date must be YYYY-MM-DD");
  const windowStart = localDateTime(date, startHour);
  const windowEnd = localDateTime(date, endHour);
  const intervals = [];
  for (const record of records) {
    if (record?.precipitationAccumulationPeriodHours !== 3 || typeof record.time !== "string") continue;
    const match = record.time.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
    if (!match) continue;
    const end = localDateTime(match[1], Number(match[2])) + Number(match[3]) * 60_000;
    const start = end - 3 * 60 * 60_000;
    if (start < windowEnd && end > windowStart) intervals.push({record, start, end});
  }
  intervals.sort((a,b) => a.start - b.start);
  let cursor = windowStart;
  let exactCoverage = intervals.length > 0;
  for (const interval of intervals) {
    if (interval.start !== cursor) exactCoverage = false;
    cursor = interval.end;
  }
  exactCoverage = exactCoverage && cursor === windowEnd;
  const selected = intervals.map(x => x.record);
  const probabilities = selected.map(x => x.precipitationProbabilityPct).filter(finite);
  const rainAmounts = selected.map(x => x.precipitationMm);
  const rainComplete = exactCoverage && rainAmounts.length > 0 && rainAmounts.every(finite);
  return {
    status: rainComplete ? "available" : selected.length ? "interval_reference_only" : "incomplete",
    date,
    daytimeWindow: `${String(startHour).padStart(2,"0")}:00–${String(endHour).padStart(2,"0")}:00`,
    temporalResolution: "3-hourly",
    intervalsReturned: selected.length,
    expectedIntervals: exactCoverage ? selected.length : null,
    exactDaytimeCoverage: exactCoverage,
    intervalStartTimes: intervals.map(x => new Date(x.start).toISOString().slice(11,16)),
    intervalEndTimes: intervals.map(x => new Date(x.end).toISOString().slice(11,16)),
    daytimeRainfallMm: rainComplete ? Number(rainAmounts.reduce((sum, value) => sum + value, 0).toFixed(1)) : null,
    daytimeRainProbabilityReferencePct: probabilities.length ? Math.max(...probabilities) : null,
    probabilityInterpretation: "白天重疊的三小時區間降雨機率最高值，不是整日事件機率",
    records: selected
  };
}

export function summarizeDaytimeHourly(records, {date, startHour = 9, endHour = 15} = {}) {
  if (!Array.isArray(records)) throw new TypeError("records must be an array");
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new TypeError("date must be YYYY-MM-DD");
  const selected = selectDaytimeHourly(records.filter(x => x?.time?.startsWith(date)), {startHour, endHour});
  const values = key => selected.map(x => x[key]).filter(finite);
  const rainfall = values("precipitationMm");
  const probability = values("precipitationProbabilityPct");
  const temperatures = values("temperatureC");
  return {
    status: selected.length === endHour - startHour ? "available" : "incomplete",
    date,
    daytimeWindow: `${String(startHour).padStart(2,"0")}:00–${String(endHour).padStart(2,"0")}:00`,
    temporalResolution: "hourly",
    hoursReturned: selected.length,
    expectedHours: endHour - startHour,
    daytimeRainfallMm: rainfall.length === selected.length ? Number(rainfall.reduce((a,b)=>a+b,0).toFixed(1)) : null,
    daytimeRainProbabilityReferencePct: probability.length ? Math.max(...probability) : null,
    daytimeTemperatureMinC: temperatures.length ? Math.min(...temperatures) : null,
    daytimeTemperatureMaxC: temperatures.length ? Math.max(...temperatures) : null,
    records: selected
  };
}

export function selectForecaDaytimeIntervals(records, {date, startHour = 9, endHour = 15} = {}) {
  if (!Array.isArray(records)) throw new TypeError("records must be an array");
  if (typeof date !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(date)) throw new TypeError("date must be YYYY-MM-DD");
  const startWindow = startHour * 60;
  const endWindow = endHour * 60;
  return records.filter(record => {
    if (record?.precipitationAccumulationPeriodHours !== 3 || typeof record.time !== "string") return false;
    const match = record.time.match(/^(\\d{4}-\\d{2}-\\d{2})T(\\d{2}):(\\d{2})/);
    if (!match || match[1] !== date) return false;
    const end = Number(match[2]) * 60 + Number(match[3]);
    const start = end - 180;
    return start < endWindow && end > startWindow;
  });
}

export function formatForecaIntervalLabel(timestamp) {
  const match = String(timestamp ?? "").match(/T(\\d{2}):(\\d{2})/);
  if (!match) return "—";
  const end = Number(match[1]) * 60 + Number(match[2]);
  const start = end - 180;
  const clock = value => {
    const normalized = ((value % 1440) + 1440) % 1440;
    return `${String(Math.floor(normalized / 60)).padStart(2,"0")}:${String(normalized % 60).padStart(2,"0")}`;
  };
  return `${clock(start)}–${clock(end)}`;
}
