/**
 * Strict, pure normalizers for long-range climate and forecast evidence.
 *
 * No fetching, interpolation, station data, ERA5-Land or SEAS5 hindcast.
 * Values are accepted only when their units, dates/periods and provenance
 * are explicit. Precipitation anomaly and EFI remain separate evidence.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const validDate = value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T12:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const validMonth = value => typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const provenanceValid = row => typeof row?.source === "string" && !!row.source.trim() &&
  typeof row?.sourceVersion === "string" && !!row.sourceVersion.trim();
const celsius = unit => ["c", "°c", "degc", "celsius"].includes(String(unit ?? "").trim().toLowerCase());
const temperatureDelta = unit => celsius(unit) ||
  ["k", "kelvin"].includes(String(unit ?? "").trim().toLowerCase());
const percentagePoints = unit => ["pp", "percentage_points", "percentage points", "% points"].includes(
  String(unit ?? "").trim().toLowerCase()
);
const percent = unit => ["%", "percent", "percentage"].includes(String(unit ?? "").trim().toLowerCase());

function normalizeCommonSignal(row, period) {
  if (!row || typeof row !== "object" || !provenanceValid(row)) return null;
  if (period === "weekly") {
    if (!validDate(row.validFrom) || !validDate(row.validTo) || row.validFrom > row.validTo) return null;
  } else if (!validMonth(row.month)) return null;

  const units = row.units ?? {};
  const temperatureAnomalyC = finite(row.temperatureAnomaly) && temperatureDelta(units.temperatureAnomaly)
    ? row.temperatureAnomaly : null;
  const wetDayFrequencyAnomalyPp =
    finite(row.wetDayFrequencyAnomaly) && percentagePoints(units.wetDayFrequencyAnomaly)
      ? row.wetDayFrequencyAnomaly : null;

  return {
    ...(period === "weekly" ? { validFrom: row.validFrom, validTo: row.validTo } : { month: row.month }),
    temperatureAnomalyC,
    wetDayFrequencyAnomalyPp,
    precipitationAnomaly: finite(row.precipitationAnomaly) ? row.precipitationAnomaly : null,
    precipitationAnomalyUnit: typeof units.precipitationAnomaly === "string" ? units.precipitationAnomaly : null,
    precipitationEfi: finite(row.precipitationEfi) ? row.precipitationEfi : null,
    modelFamily: typeof row.modelFamily === "string" ? row.modelFamily : null,
    sourceEvidence: {
      source: row.source.trim(),
      sourceVersion: row.sourceVersion.trim(),
      ...(row.modelFamily ? { modelFamily: row.modelFamily } : {}),
      ...(row.validToDerivation ? { validToDerivation: row.validToDerivation } : {}),
      ...(typeof units.temperatureAnomaly === "string" ? { temperatureAnomalyInputUnit: units.temperatureAnomaly } : {}),
      ...(row.issuedAt ? { issuedAt: row.issuedAt } : {})
    },
    units: {
      temperatureAnomalyC: temperatureAnomalyC === null ? null : "°C",
      wetDayFrequencyAnomalyPp: wetDayFrequencyAnomalyPp === null ? null : "percentage_points"
    }
  };
}

export function normalizeWeeklySignal(row) {
  return normalizeCommonSignal(row, "weekly");
}

export function normalizeMonthlySignal(row) {
  return normalizeCommonSignal(row, "monthly");
}

export function normalizeDailyClimateNormal(row) {
  if (!row || typeof row !== "object" || !validDate(row.date) || !provenanceValid(row)) return null;
  const units = row.units ?? {};
  const values = row.values ?? {};
  const highMeanC = finite(values.highMean) && celsius(units.highMean) ? values.highMean : null;
  const lowMeanC = finite(values.lowMean) && celsius(units.lowMean) ? values.lowMean : null;
  const highStdC = finite(values.highStd) && celsius(units.highStd) ? values.highStd : null;
  const lowStdC = finite(values.lowStd) && celsius(units.lowStd) ? values.lowStd : null;
  const wetDayFrequencyPct = finite(values.wetDayFrequency) && percent(units.wetDayFrequency)
    ? values.wetDayFrequency : null;
  const sampleYears = Number.isInteger(row.sampleYears) && row.sampleYears > 0 ? row.sampleYears : null;

  if (![highMeanC, lowMeanC, highStdC, lowStdC, wetDayFrequencyPct].some(finite)) return null;
  return {
    date: row.date, highMeanC, lowMeanC, highStdC, lowStdC, wetDayFrequencyPct, sampleYears,
    sourceEvidence: {
      source: row.source.trim(), sourceVersion: row.sourceVersion.trim(),
      ...(row.periodStart ? { periodStart: row.periodStart } : {}),
      ...(row.periodEnd ? { periodEnd: row.periodEnd } : {})
    },
    units: {
      highMeanC: highMeanC === null ? null : "°C",
      lowMeanC: lowMeanC === null ? null : "°C",
      highStdC: highStdC === null ? null : "°C",
      lowStdC: lowStdC === null ? null : "°C",
      wetDayFrequencyPct: wetDayFrequencyPct === null ? null : "%"
    }
  };
}

export function normalizeForecastEvidence({ climateNormals = [], weeklySignals = [], monthlySignals = [] } = {}) {
  const normals = (Array.isArray(climateNormals) ? climateNormals : [])
    .map(normalizeDailyClimateNormal).filter(Boolean);
  const weekly = (Array.isArray(weeklySignals) ? weeklySignals : [])
    .map(normalizeWeeklySignal).filter(Boolean);
  const monthly = (Array.isArray(monthlySignals) ? monthlySignals : [])
    .map(normalizeMonthlySignal).filter(Boolean);
  return { climateNormals: normals, weeklySignals: weekly, monthlySignals: monthly };
}

/**
 * Map Open-Meteo Seasonal API sections using returned unit dictionaries.
 * The API weekly axis supplies period start dates but not explicit end dates
 * in the current response contract; those rows fail closed unless validTo is
 * separately present. Monthly dates are accepted only as first-of-month keys.
 */
export function normalizeOpenMeteoSeasonalPayload(payload, {
  source = "Open-Meteo Seasonal Forecast API",
  model = "ecmwf_seasonal_seamless"
} = {}) {
  if (!payload || typeof payload !== "object") {
    return { weeklySignals: [], monthlySignals: [], quality: { weeklyRejectedMissingValidTo: 0, monthlyRejectedInvalidMonth: 0 } };
  }
  const modelName = String(payload.model ?? model);
  const sourceVersion = modelName;
  const weeklySection = payload.weekly ?? {};
  const monthlySection = payload.monthly ?? {};
  const weeklyUnits = payload.weekly_units ?? payload.weeklyUnits ?? {};
  const monthlyUnits = payload.monthly_units ?? payload.monthlyUnits ?? {};
  const weeklySignals = [];
  const monthlySignals = [];
  let weeklyRejectedMissingValidTo = 0;
  let monthlyRejectedInvalidMonth = 0;

  const weeklyTimes = Array.isArray(weeklySection.time) ? weeklySection.time : [];
  for (let i = 0; i < weeklyTimes.length; i++) {
    const validFrom = String(weeklyTimes[i] ?? "").slice(0, 10);
    const validToRaw = weeklySection.validTo?.[i] ?? weeklySection.valid_to?.[i] ?? null;
    const validTo = typeof validToRaw === "string" ? validToRaw.slice(0, 10) : null;
    if (!validDate(validFrom) || !validDate(validTo) || validTo < validFrom) {
      weeklyRejectedMissingValidTo++;
      continue;
    }
    const temperature = weeklySection.temperature_2m_anomaly?.[i];
    const precipitation = weeklySection.precipitation_anomaly?.[i];
    const efi = weeklySection.precipitation_efi?.[i];
    const row = normalizeWeeklySignal({
      validFrom, validTo,
      temperatureAnomaly: finite(temperature) ? temperature : null,
      precipitationAnomaly: finite(precipitation) ? precipitation : null,
      precipitationEfi: finite(efi) ? efi : null,
      units: {
        temperatureAnomaly: weeklyUnits.temperature_2m_anomaly,
        precipitationAnomaly: weeklyUnits.precipitation_anomaly
      },
      source, sourceVersion, modelFamily: "ECMWF-EC46",
      validToDerivation: weeklySection.periodEndDerivation ??
        (validToRaw ? "provider-explicit" : null)
    });
    if (row) weeklySignals.push(row);
  }

  const monthlyTimes = Array.isArray(monthlySection.time) ? monthlySection.time : [];
  for (let i = 0; i < monthlyTimes.length; i++) {
    const rawTime = String(monthlyTimes[i] ?? "");
    const month = /^\d{4}-\d{2}-01$/.test(rawTime) ? rawTime.slice(0, 7) :
      /^\d{4}-\d{2}$/.test(rawTime) ? rawTime : null;
    if (!validMonth(month)) {
      monthlyRejectedInvalidMonth++;
      continue;
    }
    const temperature = monthlySection.temperature_2m_anomaly?.[i];
    const precipitation = monthlySection.precipitation_anomaly?.[i];
    const efi = monthlySection.precipitation_efi?.[i];
    const row = normalizeMonthlySignal({
      month,
      temperatureAnomaly: finite(temperature) ? temperature : null,
      precipitationAnomaly: finite(precipitation) ? precipitation : null,
      precipitationEfi: finite(efi) ? efi : null,
      units: {
        temperatureAnomaly: monthlyUnits.temperature_2m_anomaly,
        precipitationAnomaly: monthlyUnits.precipitation_anomaly
      },
      source, sourceVersion, modelFamily: "ECMWF-SEAS5"
    });
    if (row) monthlySignals.push(row);
  }

  return {
    weeklySignals, monthlySignals,
    quality: { weeklyRejectedMissingValidTo, monthlyRejectedInvalidMonth }
  };
}


const storedEra5DayNumber = date => {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  if (month === 2 && day === 29) return null;
  const ordinal = Math.floor((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / 86400000) + 1;
  return ordinal - (month > 2 && ((year % 4 === 0 && year % 100 !== 0) || year % 400 === 0) ? 1 : 0);
};

const meanFinite = values => {
  const valid = values.filter(finite);
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
};

/**
 * Convert the repository's audited ERA5 365-day regional normal into the
 * canonical daily-estimator input contract. This is a deterministic
 * calendar lookup, not a forecast or interpolation of weekly/monthly signals.
 *
 * Unit profile is intentionally restricted to this known dataset schema:
 * highMean/lowMean are °C, rainFrequency is %, and rain quantiles are mm.
 * The dataset does not contain highStd/lowStd; these remain null.
 */
export function normalizeStoredEra5RegionDailyNormals(dataset, regionId, dates) {
  if (!dataset || dataset.provider !== "Open-Meteo Historical Weather API" ||
      dataset.model !== "ERA5 reanalysis" || dataset.referencePeriod !== "1991-2020" ||
      !dataset.generatedAt || !dataset.regions || typeof dataset.regions !== "object") {
    throw new TypeError("Unsupported or incomplete stored ERA5 climate dataset");
  }
  if (typeof regionId !== "string" || !regionId.trim()) {
    throw new TypeError("regionId is required");
  }
  if (!Array.isArray(dates) || !dates.length || !dates.every(validDate)) {
    throw new TypeError("dates must be a non-empty array of valid YYYY-MM-DD dates");
  }
  const region = dataset.regions[regionId];
  if (!region || region.id !== regionId || region.status !== "complete" ||
      !Array.isArray(region.daily) || region.daily.length !== 365) {
    throw new TypeError("Stored ERA5 daily normals are unavailable for region " + regionId);
  }
  for (let i = 0; i < 365; i++) {
    const row = region.daily[i];
    if (!row || row.dayOfYear !== i + 1 ||
        !finite(row.highMean) || !finite(row.lowMean) ||
        !finite(row.rainFrequency) || row.rainFrequency < 0 || row.rainFrequency > 100 ||
        !Number.isInteger(row.rainSampleYears) || row.rainSampleYears < 1 ||
        !Number.isInteger(row.temperatureSampleYears) || row.temperatureSampleYears < 1) {
      throw new TypeError("Invalid stored ERA5 daily row " + regionId + " day " + (i + 1));
    }
  }

  return dates.map(date => {
    let sourceRows;
    if (date.slice(5, 10) === "02-29") {
      sourceRows = [region.daily[58], region.daily[59]];
    } else {
      sourceRows = [region.daily[storedEra5DayNumber(date) - 1]];
    }
    const sampleYears = Math.min(...sourceRows.flatMap(row =>
      [row.rainSampleYears, row.temperatureSampleYears]));
    return {
      date,
      highMeanC: meanFinite(sourceRows.map(row => row.highMean)),
      lowMeanC: meanFinite(sourceRows.map(row => row.lowMean)),
      highStdC: null,
      lowStdC: null,
      wetDayFrequencyPct: meanFinite(sourceRows.map(row => row.rainFrequency)),
      sampleYears,
      sourceEvidence: {
        source: dataset.provider,
        sourceVersion: dataset.generatedAt,
        model: dataset.model,
        referencePeriod: dataset.referencePeriod,
        regionId,
        leapDayPolicy: date.slice(5, 10) === "02-29" ? "mean-of-Feb-28-and-Mar-01" : "365-day-calendar-lookup",
        unavailableFields: ["highStdC", "lowStdC"]
      },
      units: {
        highMeanC: "°C",
        lowMeanC: "°C",
        highStdC: null,
        lowStdC: null,
        wetDayFrequencyPct: "%"
      }
    };
  });
}
