/**
 * Conservative regional daily estimator for D17-D90.
 *
 * This module uses only explicitly normalized daily climate normals and
 * weekly/monthly anomaly signals supplied by upstream adapters.
 * It does not fetch data, use station observations, ERA5-Land or SEAS5 hindcasts,
 * or turn aggregate rainfall into a date-specific rainfall forecast.
 *
 * Temperature estimates are climatological daily baselines shifted by a
 * broad temperature anomaly. Rainfall is represented only as a broad wet-day
 * frequency tendency when the upstream signal has explicit percentage-point
 * semantics. All uncertainty ranges are indicative and are not calibrated
 * probabilities.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const round1 = value => finite(value) ? Math.round(value * 10) / 10 : null;
const validDate = value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T12:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

function selectSignal({ leadDay, weeklySignal, monthlySignal, bridgeSignal }) {
  if (leadDay >= 17 && leadDay <= 41) return weeklySignal;
  if (leadDay >= 42 && leadDay <= 45) return bridgeSignal;
  if (leadDay >= 46 && leadDay <= 90) return monthlySignal;
  return null;
}

/**
 * @param {object} input
 * @param {string} input.dateLocal Local YYYY-MM-DD date.
 * @param {number} input.leadDay Forecast lead day, 17..90.
 * @param {object} input.climateNormal Daily calendar-date climate baseline:
 *   highMeanC, lowMeanC, highStdC, lowStdC, wetDayFrequencyPct, sampleYears.
 * @param {object} input.weeklySignal D17-D41 signal, with temperatureAnomalyC
 *   and/or wetDayFrequencyAnomalyPp.
 * @param {object} input.monthlySignal D46-D90 signal, same normalized units.
 * @param {object} input.bridgeSignal D42-D45 weighted transition signal.
 */
export function estimateRegionalDailyOutlook({
  dateLocal,
  leadDay,
  climateNormal,
  weeklySignal = null,
  monthlySignal = null,
  bridgeSignal = null
} = {}) {
  if (!validDate(dateLocal)) throw new TypeError("dateLocal must be a valid YYYY-MM-DD date");
  if (!Number.isInteger(leadDay) || !((leadDay >= 17 && leadDay <= 90))) {
    throw new RangeError("leadDay must be in D17-D90");
  }
  if (leadDay >= 42 && leadDay <= 45 && !bridgeSignal) {
    throw new TypeError("bridgeSignal is required for D42-D45");
  }
  if (!climateNormal || typeof climateNormal !== "object" || Array.isArray(climateNormal)) {
    throw new TypeError("climateNormal is required");
  }

  const signal = selectSignal({ leadDay, weeklySignal, monthlySignal, bridgeSignal });
  const precipitationAnomalyUnit = String(signal?.precipitationAnomalyUnit ?? "").trim().toLowerCase();
  const hasMillimetrePrecipitationAnomaly = finite(signal?.precipitationAnomaly) &&
    ["mm", "millimeter", "millimeters", "millimetre", "millimetres"].includes(precipitationAnomalyUnit);
  const hasSignal = !!signal && (finite(signal.temperatureAnomalyC) ||
    finite(signal.wetDayFrequencyAnomalyPp) || hasMillimetrePrecipitationAnomaly ||
    finite(signal.precipitationEfi));
  const highBase = finite(climateNormal.highMeanC) ? climateNormal.highMeanC : null;
  const lowBase = finite(climateNormal.lowMeanC) ? climateNormal.lowMeanC : null;
  const temperatureAnomaly = hasSignal && finite(signal.temperatureAnomalyC)
    ? clamp(signal.temperatureAnomalyC, -5, 5) : 0;
  const high = finite(highBase) ? round1(highBase + temperatureAnomaly) : null;
  const low = finite(lowBase) ? round1(lowBase + temperatureAnomaly) : null;

  const wetBase = finite(climateNormal.wetDayFrequencyPct)
    ? clamp(climateNormal.wetDayFrequencyPct, 0, 100) : null;
  const wetAnomaly = hasSignal && finite(signal.wetDayFrequencyAnomalyPp)
    ? clamp(signal.wetDayFrequencyAnomalyPp, -30, 30) : 0;
  const wetFrequency = finite(wetBase) ? round1(clamp(wetBase + wetAnomaly, 0, 100)) : null;
  // EFI and period precipitation anomalies support qualitative tendency only.
  // They are not converted into daily rainfall amounts or daily probabilities.
  const efi = finite(signal?.precipitationEfi) ? signal.precipitationEfi : null;
  const precipitationAnomaly = hasMillimetrePrecipitationAnomaly ? signal.precipitationAnomaly : null;
  const precipitationTendency = efi !== null
    ? (efi >= 0.5 ? "偏濕" : efi <= -0.5 ? "偏乾" : "接近正常")
    : precipitationAnomaly !== null
      ? (precipitationAnomaly >= 0.5 ? "偏濕" : precipitationAnomaly <= -0.5 ? "偏乾" : "接近正常")
      : finite(signal?.wetDayFrequencyAnomalyPp)
        ? (wetAnomaly >= 3 ? "偏濕" : wetAnomaly <= -3 ? "偏乾" : "接近正常") : null;

  // Spread grows with lead time. These are transparent planning envelopes,
  // not statistically calibrated prediction intervals.
  const leadExpansion = leadDay <= 41
    ? 1.5 + (leadDay - 17) * 0.04
    : leadDay <= 45
      ? 2.5 + (leadDay - 42) * 0.04
      : 2.62 + (leadDay - 46) * 0.035;
  const highStd = finite(climateNormal.highStdC) ? Math.max(0, climateNormal.highStdC) : null;
  const lowStd = finite(climateNormal.lowStdC) ? Math.max(0, climateNormal.lowStdC) : null;
  const highHalfWidth = finite(highStd) ? round1(Math.max(leadExpansion, highStd)) : null;
  const lowHalfWidth = finite(lowStd) ? round1(Math.max(leadExpansion, lowStd)) : null;
  const wetHalfWidth = leadDay <= 41 ? 20 : 25;

  const temperatureAvailable = finite(high) || finite(low);
  const wetAvailable = finite(wetFrequency);
  const sampleYears = finite(climateNormal.sampleYears) ? climateNormal.sampleYears : null;
  const confidenceLevel = hasSignal ? (leadDay <= 45 ? "low" : "very-low") : "very-low";
  const variableConfidence = {
    temperature: temperatureAvailable ? confidenceLevel : "unavailable",
    wetDayFrequency: wetAvailable ? confidenceLevel : "unavailable",
    precipitationTendency: precipitationTendency ? confidenceLevel : "unavailable"
  };

  const missingInputs = [];
  if (!signal || !hasSignal) missingInputs.push(leadDay <= 41 ? "weekly-anomaly-signal" : "monthly-anomaly-signal");
  if (!temperatureAvailable && !wetAvailable) missingInputs.push("usable-daily-climate-normal");

  return {
    schemaVersion: 1,
    recordType: "regional-daily-outlook-estimate",
    date: dateLocal,
    leadDay,
    horizonBand: leadDay <= 41 ? "D17-D41" : leadDay <= 45 ? "D42-D45-BRIDGE" : "D46-D90",
    status: (temperatureAvailable || wetAvailable) ? (hasSignal ? "estimated" : "partial") : "unavailable",
    highEstimate: high,
    lowEstimate: low,
    temperatureMinEstimateC: low,
    temperatureMaxEstimateC: high,
    precipitationAmountEstimateMm: null,
    dailyRainProbabilityPct: null,
    wetDayFrequencyEstimatePct: wetFrequency,
    precipitationTendency,
    transitionBlend: bridgeSignal ? {
      weeklyWeight: bridgeSignal.blendWeights?.weekly ?? null,
      monthlyWeight: bridgeSignal.blendWeights?.monthly ?? null,
      sourceCoverage: bridgeSignal.sourceCoverage ?? null
    } : null,
    weatherCode: null,
    weatherTendency: null,
    confidenceByVariable: variableConfidence,
    confidence: confidenceLevel,
    uncertainty: {
      calibrated: false,
      temperatureHighRangeC: finite(high) && finite(highHalfWidth)
        ? [round1(high - highHalfWidth), round1(high + highHalfWidth)] : null,
      temperatureLowRangeC: finite(low) && finite(lowHalfWidth)
        ? [round1(low - lowHalfWidth), round1(low + lowHalfWidth)] : null,
      wetDayFrequencyRangePct: finite(wetFrequency)
        ? [round1(clamp(wetFrequency - wetHalfWidth, 0, 100)),
          round1(clamp(wetFrequency + wetHalfWidth, 0, 100))] : null,
      note: "指示性估算範圍，尚未經歷史回測校準；不是逐日降雨機率"
    },
    evidence: {
      climateNormal: {
        sampleYears,
        highMeanC: highBase,
        lowMeanC: lowBase,
        wetDayFrequencyPct: wetBase
      },
      broadAnomalySignal: hasSignal ? {
        temperatureAnomalyC: finite(signal.temperatureAnomalyC)
          ? temperatureAnomaly : null,
        wetDayFrequencyAnomalyPp: finite(signal.wetDayFrequencyAnomalyPp) ? wetAnomaly : null,
        precipitationAnomaly, precipitationEfi: efi
      } : null
    },
    missingInputs,
    policy: {
      dailyRainProbabilityPct: null,
      wetDayFrequencyIsNotDailyRainProbability: true,
      aggregateSignalWasNotCopiedToDailyWeather: true,
      rainfallAmountNotInvented: true,
      rankingInputEligible: false,
      productionEnabled: false,
      transitionBridge: leadDay >= 42 && leadDay <= 45
    }
  };
}
