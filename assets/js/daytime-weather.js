/**
 * Daytime-only weather evidence rules shared by all 80 golf subregions.
 * Window is local civil time 06:00–18:00: hourly accumulation periods are
 * [06:00,18:00); 18:00 is the end boundary, not a further accumulation hour.
 * Foreca 3-hourly precipitation probability is a reference signal only:
 * report the maximum daytime interval probability, never call it a true
 * daily probability or convert it into hourly values. Foreca timestamps mark
 * the END of each 3-hour accumulation: 09, 12, 15 and 18 cover 06–18.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const hourOf = timestamp => {
  if (typeof timestamp !== "string") return null;
  const match = timestamp.match(/T(\d{2}):\d{2}/);
  return match ? Number(match[1]) : null;
};

export function selectDaytimeHourly(records, {startHour = 6, endHour = 18} = {}) {
  if (!Array.isArray(records)) throw new TypeError("records must be an array");
  if (!Number.isInteger(startHour) || !Number.isInteger(endHour) || startHour < 0 || endHour > 24 || startHour >= endHour) {
    throw new RangeError("Invalid daytime window");
  }
  return records.filter(record => {
    const hour = hourOf(record?.time);
    return hour !== null && hour >= startHour && hour < endHour;
  });
}

export function summarizeForecaThreeHourlyDaytime(records, {date, startHour = 6, endHour = 18} = {}) {
  if (!Array.isArray(records)) throw new TypeError("records must be an array");
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new TypeError("date must be YYYY-MM-DD");
  const expectedSlots = Math.ceil((endHour - startHour) / 3);
  const expectedEndHours = Array.from({length: expectedSlots}, (_, index) => startHour + (index + 1) * 3);
  const byEndHour = new Map();
  for (const record of records) {
    if (typeof record?.time !== "string" || !record.time.startsWith(date)) continue;
    const hour = hourOf(record.time);
    if (expectedEndHours.includes(hour) && record.precipitationAccumulationPeriodHours === 3 && !byEndHour.has(hour)) {
      byEndHour.set(hour, record);
    }
  }
  const selected = expectedEndHours.map(hour => byEndHour.get(hour)).filter(Boolean);
  const probabilities = selected.map(x => x.precipitationProbabilityPct).filter(finite);
  const rainAmounts = selected.map(x => x.precipitationMm).filter(finite);
  return {
    status: selected.length === expectedSlots ? "available" : "incomplete",
    date,
    daytimeWindow: `${String(startHour).padStart(2,"0")}:00–${String(endHour).padStart(2,"0")}:00`,
    temporalResolution: "3-hourly",
    intervalsReturned: selected.length,
    expectedIntervals: expectedSlots,
    daytimeRainfallMm: selected.length === expectedSlots && rainAmounts.length === expectedSlots
      ? Number(rainAmounts.reduce((sum, value) => sum + value, 0).toFixed(1)) : null,
    daytimeRainProbabilityReferencePct: probabilities.length
      ? Math.max(...probabilities) : null,
    probabilityInterpretation: "白天三小時時段降雨機率參考值（區間最高值），不是整日事件機率",
    records: selected
  };
}

export function summarizeDaytimeHourly(records, {date, startHour = 6, endHour = 18} = {}) {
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
