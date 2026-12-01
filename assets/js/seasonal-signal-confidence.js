const DEFAULT_EPSILON = Object.freeze({
  temperatureAnomalyC: 0.1,
  precipitationAnomaly: 0.5
});

export function classifySeasonalField({
  weeklyPeriods,
  expectedWeeklyPeriods = 4,
  monthlyPeriods,
  expectedMonthlyPeriods = 2,
  reversalCount = 0,
  opposedCount = 0,
  insufficientOverlapCount = 0,
  status = "complete"
}) {
  const coverageComplete = status === "complete" &&
    weeklyPeriods >= expectedWeeklyPeriods &&
    monthlyPeriods >= expectedMonthlyPeriods &&
    insufficientOverlapCount === 0;
  if (!coverageComplete) {
    return {
      classification: "insufficient-data",
      label: "資料不足",
      reason: "weekly/monthly coverage or overlap is incomplete; no imputation"
    };
  }
  if (reversalCount > 0 || opposedCount > 0) {
    return {
      classification: "mixed-signals",
      label: "訊號混合",
      reason: "weekly reversals or EC46/SEAS5 directional disagreement"
    };
  }
  return {
    classification: "directionally-stable",
    label: "方向穩定",
    reason: "complete coverage with no detected reversal or directional disagreement"
  };
}

export function classifySeasonalRegion(fields) {
  const values = Object.values(fields);
  const classification = values.some(row => row.classification === "insufficient-data")
    ? "insufficient-data"
    : values.some(row => row.classification === "mixed-signals")
      ? "mixed-signals"
      : "directionally-stable";
  const labels = {
    "directionally-stable": "方向穩定",
    "mixed-signals": "訊號混合",
    "insufficient-data": "資料不足"
  };
  return { classification, label: labels[classification] };
}

export function buildSeasonalHorizonCoverage(referenceDate) {
  const shift = days => new Date(Date.parse(referenceDate + "T00:00:00Z") + (days - 1) * 86400000)
    .toISOString().slice(0, 10);
  return [
    {
      horizon: "D17-D41",
      start: shift(17),
      end: shift(41),
      source: "ECMWF EC46",
      temporalResolution: "weekly",
      availability: "available",
      userLabel: "週尺度趨勢",
      limitation: "週異常訊號，不是逐日天氣預報"
    },
    {
      horizon: "D42-D45",
      start: shift(42),
      end: shift(45),
      source: "ECMWF EC46",
      temporalResolution: "weekly",
      availability: "boundary-gap",
      userLabel: "資料空缺",
      limitation: "最後完整週期跨越 D46；不補值、不插值"
    },
    {
      horizon: "D46-D90",
      start: shift(46),
      end: shift(90),
      source: "ECMWF SEAS5",
      temporalResolution: "monthly",
      availability: "available",
      userLabel: "月尺度趨勢",
      limitation: "月異常訊號，不轉換成逐日預報"
    }
  ];
}

export function seasonalSignalEpsilon(field) {
  return DEFAULT_EPSILON[field] ?? null;
}
