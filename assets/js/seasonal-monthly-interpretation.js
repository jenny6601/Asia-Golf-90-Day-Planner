const EPSILON = Object.freeze({
  temperatureAnomalyC: 0.1,
  precipitationAnomaly: 0.5
});
const validNumber = value => typeof value === "number" && Number.isFinite(value);
const DAY_MS = 86400000;

function addDays(date, days) {
  return new Date(Date.parse(date + "T00:00:00Z") + days * DAY_MS).toISOString().slice(0, 10);
}
function monthBounds(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  return {
    start: month + "-01",
    end: new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10)
  };
}
function overlapDays(aStart, aEnd, bStart, bEnd) {
  const start = Math.max(Date.parse(aStart + "T00:00:00Z"), Date.parse(bStart + "T00:00:00Z"));
  const end = Math.min(Date.parse(aEnd + "T00:00:00Z"), Date.parse(bEnd + "T00:00:00Z"));
  return end < start ? 0 : Math.round((end - start) / DAY_MS) + 1;
}
function expectedMonths(start, end) {
  const months = [];
  const cursor = new Date(start + "T00:00:00Z");
  cursor.setUTCDate(1);
  const last = end.slice(0, 7);
  while (cursor.toISOString().slice(0, 7) <= last) {
    months.push(cursor.toISOString().slice(0, 7));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return months;
}
function normalizeUnit(value) {
  return String(value ?? "").trim().toLowerCase().replaceAll(" ", "");
}
function classify(value, epsilon, positiveLabel, negativeLabel) {
  if (!validNumber(value)) return { direction: "missing", label: "資料不足" };
  if (value > epsilon) return { direction: "positive", label: positiveLabel };
  if (value < -epsilon) return { direction: "negative", label: negativeLabel };
  return { direction: "neutral", label: "接近正常" };
}
function temperatureSignal(row) {
  const value = row.temperatureAnomalyC;
  if (!validNumber(value)) return { value: null, unit: null, direction: "missing", label: "資料不足" };
  const unit = normalizeUnit(row.units?.temperatureAnomalyC ?? row.sourceEvidence?.temperatureAnomalyInputUnit);
  if (!["°c", "c", "degc", "celsius"].includes(unit)) {
    return { value, unit: row.units?.temperatureAnomalyC ?? null, direction: "missing", label: "單位未確認" };
  }
  return { value, unit: "°C", ...classify(value, EPSILON.temperatureAnomalyC, "偏暖", "偏冷") };
}
function precipitationSignal(row) {
  const value = row.precipitationAnomaly;
  if (!validNumber(value)) return { value: null, unit: null, direction: "missing", label: "資料不足" };
  const unit = normalizeUnit(row.precipitationAnomalyUnit);
  if (!["mm", "millimeter", "millimeters", "millimetre", "millimetres"].includes(unit)) {
    return { value, unit: row.precipitationAnomalyUnit ?? null, direction: "missing", label: "單位未確認" };
  }
  return { value, unit: "mm", ...classify(value, EPSILON.precipitationAnomaly, "偏濕", "偏乾") };
}
function summarizeDirection(rows, key, positiveLabel, negativeLabel) {
  const directions = rows.map(row => row[key].direction);
  if (directions.some(value => value === "missing")) return { direction: "insufficient-data", label: "資料不足" };
  const nonNeutral = [...new Set(directions.filter(value => value !== "neutral"))];
  if (nonNeutral.length > 1) return { direction: "mixed-by-month", label: "月份間方向不一" };
  if (!nonNeutral.length) return { direction: "neutral", label: "接近正常" };
  return nonNeutral[0] === "positive"
    ? { direction: "positive", label: positiveLabel }
    : { direction: "negative", label: negativeLabel };
}

/**
 * Interpret only calendar-month anomalies overlapping D46-D90.
 * Monthly anomalies are not daily forecasts, rain totals, or probabilities.
 */
export function buildMonthlyTrendInterpretation({ monthlySignals = [], referenceDate }) {
  if (typeof referenceDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(referenceDate)) {
    throw new TypeError("referenceDate must be YYYY-MM-DD");
  }
  if (!Array.isArray(monthlySignals)) throw new TypeError("monthlySignals must be an array");
  const horizonStart = addDays(referenceDate, 45);
  const horizonEnd = addDays(referenceDate, 89);
  const months = expectedMonths(horizonStart, horizonEnd);
  const rows = months.map(month => {
    const bounds = monthBounds(month);
    const overlap = overlapDays(horizonStart, horizonEnd, bounds.start, bounds.end);
    const matches = monthlySignals.filter(row => row.month === month);
    if (matches.length !== 1) {
      return {
        month, periodStart: bounds.start, periodEnd: bounds.end, horizonOverlapDays: overlap,
        status: matches.length ? "duplicate-month" : "missing-month",
        temperature: { value: null, unit: null, direction: "missing", label: "資料不足" },
        precipitation: { value: null, unit: null, direction: "missing", label: "資料不足" },
        provenance: null
      };
    }
    const row = matches[0];
    const temperature = temperatureSignal(row);
    const precipitation = precipitationSignal(row);
    return {
      month, periodStart: bounds.start, periodEnd: bounds.end, horizonOverlapDays: overlap,
      status: temperature.direction === "missing" && precipitation.direction === "missing"
        ? "signals-missing" : "available",
      temperature,
      precipitation,
      provenance: {
        source: row.sourceEvidence?.source ?? null,
        sourceVersion: row.sourceEvidence?.sourceVersion ?? null,
        modelFamily: row.modelFamily ?? row.sourceEvidence?.modelFamily ?? null,
        issuedAt: row.sourceEvidence?.issuedAt ?? null
      }
    };
  });
  const missingMonths = rows.filter(row => row.status !== "available").map(row => row.month);
  const sourceVersions = [...new Set(rows.map(row => row.provenance?.sourceVersion).filter(Boolean))];
  const sources = [...new Set(rows.map(row => row.provenance?.source).filter(Boolean))];
  return {
    horizon: { start: horizonStart, end: horizonEnd, temporalResolution: "monthly" },
    expectedMonthCount: months.length,
    availableMonthCount: rows.filter(row => row.status === "available").length,
    missingMonths,
    temperature: summarizeDirection(rows, "temperature", "偏暖", "偏冷"),
    precipitation: summarizeDirection(rows, "precipitation", "偏濕", "偏乾"),
    source: sources.length === 1 ? sources[0] : sources,
    sourceVersions,
    months: rows,
    limitation: "月距平只代表該月相對模式氣候基準的偏差；不是逐日天氣、降雨總量或降雨機率。"
  };
}

export const monthlyTrendEpsilon = field => EPSILON[field] ?? null;
