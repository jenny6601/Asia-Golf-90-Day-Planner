/**
 * Generic eight-country regional 5-day / 3-round recommendation engine.
 *
 * Input is the canonical regional daily forecast record emitted by forecast-engine.js.
 * Long-range wet-day frequency is used only as a climatological wetness-risk index;
 * it is never exposed or described as a date-specific rain probability.
 * Missing daily evidence is not imputed. No UI, network, or provider dependencies.
 */
const DAY_MS = 86400000;
const isFiniteNumber = value => typeof value === "number" && Number.isFinite(value);
const clamp = (value, min = 0, max = 100) => Math.min(max, Math.max(min, value));
const validDate = value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T12:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const addDays = (date, n) => new Date(Date.parse(date + "T12:00:00Z") + n * DAY_MS).toISOString().slice(0, 10);
const dayDiff = (a, b) => Math.round((Date.parse(a + "T12:00:00Z") - Date.parse(b + "T12:00:00Z")) / DAY_MS);
const confidenceRank = value => value === "high" ? 3 : value === "medium" ? 2 : value === "low" ? 1 : 0;
const snowCode = code => [71, 73, 75, 77, 85, 86].includes(code);
const isSnow = weather => {
  const hourly = Array.isArray(weather?.playWindow?.hourly) ? weather.playWindow.hourly : [];
  const hourlySnow = hourly.some(item =>
    /\\b(?:snow|flurries)\\b|降雪|下雪|飄雪/i.test(
      String(item?.conditions ?? "") + " " + String(item?.icon ?? "")
    )
  );
  return snowCode(weather?.weatherCode)
    || [weather?.snowfallEstimateMm, weather?.snowfallMm, weather?.snowAmountMm, weather?.snowCm]
      .some(value => isFiniteNumber(value) && value > 0)
    || /snow|降雪|下雪|雪/i.test(String(weather?.weatherTendency ?? ""))
    || hourlySnow;
};

function assessRecord(record, countryCode) {
  const weather = record?.weather ?? {};
  const lead = record?.leadDay;
  const short = lead >= 1 && lead <= 16;
  const long = lead >= 17 && lead <= 90;
  if (!short && !long) return { date: record?.dateLocal, riskScore: null, eligible: false, reason: "超出預報範圍" };
  let risk = null, riskBasis = null, coverage = 0;
  if (short) {
    const probability = weather.rainProbabilityPct;
    const amount = weather.precipitationAmountEstimateMm;
    const validProbability = isFiniteNumber(probability) && probability >= 0 && probability <= 100;
    const validAmount = isFiniteNumber(amount) && amount >= 0;
    if (validProbability || validAmount) {
      const pWeight = validProbability ? 0.65 : 0;
      const aWeight = validAmount ? 0.35 : 0;
      const amountIndex = validAmount ? clamp(amount / 10 * 100) : 0;
      risk = (pWeight * (validProbability ? probability : 0) + aWeight * amountIndex) / (pWeight + aWeight);
      coverage = (Number(validProbability) + Number(validAmount)) / 2;
      riskBasis = validProbability && validAmount ? "逐日降雨機率＋雨量影響指數" :
        validProbability ? "逐日降雨機率" : "逐日雨量影響指數";
    }
  } else if (isFiniteNumber(weather.wetDayFrequencyEstimatePct)
      && weather.wetDayFrequencyEstimatePct >= 0 && weather.wetDayFrequencyEstimatePct <= 100) {
    risk = weather.wetDayFrequencyEstimatePct;
    coverage = 0.5;
    riskBasis = "氣候濕日頻率風險指數（非單日降雨機率）";
    if (weather.precipitationTendency === "偏濕") risk = clamp(risk + 5);
    if (weather.precipitationTendency === "偏乾") risk = clamp(risk - 5);
  }
  const minTemp = weather.temperatureMinEstimateC;
  const coldRestricted = isFiniteNumber(minTemp) && minTemp <= 0;
  const snowRestricted = ["JP", "KR"].includes(countryCode) && isSnow(weather);
  const eligible = risk !== null && !coldRestricted && !snowRestricted;
  const variableConfidence = record?.confidenceByVariable ?? {};
  const confidence = variableConfidence.wetDayFrequency ?? variableConfidence.precipitationTendency
    ?? variableConfidence.temperature ?? (short ? "medium" : "very-low");
  const candidatePattern = long ? (record?.dailyWeatherPattern ?? null) : null;
  const pattern = candidatePattern?.version === 2 ? candidatePattern : null;
  const sequenceState = pattern?.sequenceState ?? "unavailable";
  const horizonPatternWeight = record?.horizonBand === "D17-D41" ? 4
    : record?.horizonBand === "D42-D45-BRIDGE" ? 3
    : record?.horizonBand === "D46-D90" ? 2 : 0;
  const patternAdjustment = sequenceState === "persistent-wetter-background" ? horizonPatternWeight
    : sequenceState === "persistent-drier-background" ? -horizonPatternWeight : 0;
  return {
    recordAvailable: true,
    date: record.dateLocal, leadDay: lead, horizonBand: record.horizonBand,
    riskScore: risk === null ? null : Number(risk.toFixed(2)),
    coverage, riskBasis, confidence, confidenceRank: confidenceRank(confidence),
    pattern: pattern ? {
      version: pattern.version ?? null,
      wetnessClass: pattern.wetnessClass ?? "insufficient-evidence",
      sequenceState,
      consecutiveDaysInPattern: pattern.consecutiveDaysInPattern ?? null,
      temperatureClass: pattern.temperatureClass ?? "insufficient-evidence"
    } : null,
    patternAdjustment,
    coldRestricted, snowRestricted,
    eligible, reason: snowRestricted ? "日本／韓國預報有降雪，列為不適打"
      : coldRestricted ? "最低溫達 0°C 或以下，列為不適打"
      : risk === null ? "缺少可用降雨風險資料" : "有可用降雨風險資料"
  };
}

function summarizeWindow(days, countryCode, regionId) {
  const core = days.slice(1, 4);
  // A 5D4N trip is rejected if any of its five calendar days has a hard
  // winter restriction, including either travel day—not only the three rounds.
  if (days.some(day => !day || day.recordAvailable !== true || day.coldRestricted || day.snowRestricted)) return null;
  if (core.some(day => !day || day.riskScore === null || !day.eligible)) return null;
  const meanRisk = core.reduce((sum, day) => sum + day.riskScore, 0) / 3;
  const meanCoverage = core.reduce((sum, day) => sum + day.coverage, 0) / 3;
  const minConfidence = Math.min(...core.map(day => day.confidenceRank));
  const confidencePenalty = minConfidence === 0 ? 12 : minConfidence === 1 ? 8 : minConfidence === 2 ? 3 : 0;
  const meanPatternAdjustment = core.reduce((sum, day) => sum + (day.patternAdjustment ?? 0), 0) / 3;
  const wetTravelDayThenDryGolf = days.slice(0, 2).some(day =>
    day.pattern?.sequenceState === "persistent-wetter-background") &&
    core.every(day => day.pattern?.sequenceState === "persistent-drier-background");
  const coreHorizonWeights = core.map(day => day.horizonBand === "D17-D41" ? 2
    : day.horizonBand === "D42-D45-BRIDGE" ? 1.5
    : day.horizonBand === "D46-D90" ? 1 : 0);
  const transitionWeight = coreHorizonWeights.length ? Math.min(...coreHorizonWeights) : 0;
  const transitionBonus = wetTravelDayThenDryGolf ? -transitionWeight : 0;
  const rankingScore = clamp(meanRisk + confidencePenalty + (1 - meanCoverage) * 10 +
    meanPatternAdjustment + transitionBonus);
  return {
    regionId, countryCode, startDate: days[0].date, endDate: days[4].date,
    golfDates: core.map(day => day.date),
    golfRiskIndex: Number(meanRisk.toFixed(2)),
    patternContribution: Number((meanPatternAdjustment + transitionBonus).toFixed(2)),
    patternSummary: wetTravelDayThenDryGolf ? "前段偏濕、打球日連續偏乾"
      : meanPatternAdjustment < 0 ? "打球日連續偏乾"
      : meanPatternAdjustment > 0 ? "打球日連續偏濕"
      : "型態訊號不足或接近正常",
    rankingScore: Number(rankingScore.toFixed(2)),
    confidence: minConfidence >= 3 ? "high" : minConfidence === 2 ? "medium" : minConfidence === 1 ? "low" : "very-low",
    confidenceNote: "長期濕日頻率為氣候風險參考；推薦順位未經完整歷史回測校準",
    daily: days
  };
}

/**
 * Returns independent monthly Top N lists for one subregion.
 * records: canonical records for exactly one region, or a mixed array filtered by regionId.
 */
export function recommendRegionalMonthlyTrips({ asOf, countryCode, regionId, records, topN = 3 } = {}) {
  if (!validDate(asOf)) throw new TypeError("asOf must be YYYY-MM-DD");
  if (!["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"].includes(countryCode))
    throw new TypeError("countryCode must be one of the eight supported countries");
  if (typeof regionId !== "string" || !regionId.trim()) throw new TypeError("regionId is required");
  if (!Array.isArray(records)) throw new TypeError("records must be an array");
  if (!Number.isInteger(topN) || topN < 1 || topN > 10) throw new RangeError("topN must be 1..10");

  const selected = records.filter(row => row?.geography?.subregionId === regionId);
  const byDate = new Map();
  for (const row of selected) {
    if (!validDate(row.dateLocal)) throw new TypeError("record dateLocal must be YYYY-MM-DD");
    if (byDate.has(row.dateLocal)) throw new Error("Duplicate regional date: " + row.dateLocal);
    byDate.set(row.dateLocal, assessRecord(row, countryCode));
  }
  const timeline = [];
  for (let offset = 1; offset <= 90; offset++) {
    const date = addDays(asOf, offset);
    const day = byDate.get(date) ?? { recordAvailable: false, date, riskScore: null, coverage: 0, eligible: false, confidence: "unavailable", confidenceRank: 0, reason: "缺少該日資料" };
    timeline.push(day);
  }

  // A monthly list is defined by its three golf dates, not the two travel dates.
  // This permits a valid 5-day trip to cross a month boundary while keeping all
  // three consecutive golf rounds inside the selected calendar month.
  const monthCandidates = new Map();
  for (let i = 0; i <= timeline.length - 5; i++) {
    const window = summarizeWindow(timeline.slice(i, i + 5), countryCode, regionId);
    if (!window) continue;
    const golfMonths = new Set(window.golfDates.map(date => date.slice(0, 7)));
    if (golfMonths.size !== 1) continue;
    const month = window.golfDates[0].slice(0, 7);
    if (!monthCandidates.has(month)) monthCandidates.set(month, []);
    monthCandidates.get(month).push(window);
  }

  const monthKeys = [...new Set(timeline.map(day => day.date.slice(0, 7)))];
  const monthlyTop3 = {};
  const scoreDifferenceTolerance = 3;
  for (const month of monthKeys) {
    const candidates = monthCandidates.get(month) ?? [];
    candidates.sort((a, b) => a.rankingScore - b.rankingScore
      || a.golfRiskIndex - b.golfRiskIndex || a.startDate.localeCompare(b.startDate));

    // When monthly scores are effectively tied, choose representative windows
    // from early, middle, and late month instead of selecting adjacent dates.
    const bucketFor = candidate => {
      const anchorDay = Number(candidate.golfDates[1].slice(8, 10));
      return anchorDay <= 10 ? "early" : anchorDay <= 20 ? "middle" : "late";
    };
    const chosen = [];
    const addIfSeparated = candidate => {
      if (chosen.length >= topN) return false;
      if (!chosen.every(item => Math.abs(dayDiff(candidate.startDate, item.startDate)) >= 5)) return false;
      chosen.push(candidate);
      return true;
    };
    for (const bucket of ["early", "middle", "late"]) {
      const bestInBucket = candidates.find(candidate => bucketFor(candidate) === bucket
        && chosen.every(item => Math.abs(dayDiff(candidate.startDate, item.startDate)) >= 5));
      if (bestInBucket) addIfSeparated(bestInBucket);
    }
    for (const candidate of candidates) {
      if (chosen.length === topN) break;
      addIfSeparated(candidate);
    }

    chosen.sort((a, b) => a.rankingScore - b.rankingScore
      || a.golfRiskIndex - b.golfRiskIndex || a.startDate.localeCompare(b.startDate));
    const bestScore = chosen[0]?.rankingScore ?? null;
    const scoreSpread = chosen.length > 1
      ? Number((Math.max(...chosen.map(item => item.rankingScore))
        - Math.min(...chosen.map(item => item.rankingScore))).toFixed(2))
      : 0;
    const monthlyDifferenceIsClear = scoreSpread > scoreDifferenceTolerance;
    monthlyTop3[month] = chosen.map((candidate, index) => {
      const scoreGapFromBest = Number((candidate.rankingScore - bestScore).toFixed(2));
      const sameTierAsBest = scoreGapFromBest <= scoreDifferenceTolerance;
      return {
        ...candidate,
        rank: index + 1,
        scoreGapFromBest,
        recommendationTier: sameTierAsBest ? "同級推薦" : "條件相對較弱",
        differenceAssessment: sameTierAsBest
          ? "與本月最佳候選差異不明顯"
          : "分數差異可辨識，但長期預報順位仍未經歷史回測校準",
        rankingConfidence: monthlyDifferenceIsClear ? "有可辨識差異" : "差異不明顯"
      };
    });
  }
  return {
    model: "asia-eight-country-regional-monthly-trip-v2",
    asOf, countryCode, regionId, tripLengthDays: 5, nights: 4, golfRounds: 3,
    monthlyTop3, dailyAssessment: [...byDate.values()],
    policy: {
      monthlyRankingIsRegionalOnly: true,
      noCrossCountryRanking: true,
      longRangeWetDayFrequencyIsDailyRainProbability: false,
      dailyWeatherPatternV2UsedAsSupplementaryRankingSignal: true,
      patternWeightsByHorizon: {
        "D17-D41": { persistentDry: -4, persistentWet: 4, wetLeadInThenDryGolf: -2 },
        "D42-D45-BRIDGE": { persistentDry: -3, persistentWet: 3, wetLeadInThenDryGolf: -1.5 },
        "D46-D90": { persistentDry: -2, persistentWet: 2, wetLeadInThenDryGolf: -1 }
      },
      patternVersionRequired: 2,
      patternAdjustmentsAreHeuristicNotCalibrated: true,
      missingEvidenceImputed: false,
      era5LandUsed: false,
      seas5HindcastUsed: false,
      excludedRegionIds: ["JP-OKI-YAEYAMA"],
      tripWindowWinterSafetyAppliesToAllFiveDays: true,
      japanKoreaSnowExclusionAppliesToAllFiveDays: true,
      allCountryZeroDegreeExclusionAppliesToAllFiveDays: true
    }
  };
}

/**
 * Batch adapter for buildEightCountry90DayForecast() output.
 * The generated snapshot stores records under regionPlans[].plan.records.
 */
export function recommendAllRegionalMonthlyTrips({ asOf, forecastSnapshot, topN = 3 } = {}) {
  if (!forecastSnapshot || !Array.isArray(forecastSnapshot.regionPlans))
    throw new TypeError("forecastSnapshot.regionPlans is required");
  const results = [];
  for (const regionPlan of forecastSnapshot.regionPlans) {
    const regionId = regionPlan?.regionId;
    const countryCode = regionPlan?.countryCode;
    if (!regionId || regionId === "JP-OKI-YAEYAMA") continue;
    const records = regionPlan?.plan?.records ?? regionPlan?.records;
    if (!Array.isArray(records)) {
      results.push({ regionId, countryCode, status: "unavailable", reason: "缺少標準逐日預報 records" });
      continue;
    }
    const regionAsOf = regionPlan.localReferenceDate ?? asOf;
    const result = recommendRegionalMonthlyTrips({ asOf: regionAsOf, countryCode, regionId, records, topN });
    results.push({ ...result, status: "ready" });
  }
  return {
    model: "asia-eight-country-regional-monthly-trip-batch-v2",
    asOf, regionCount: results.length, results,
    policy: {
      perRegionMonthlyTop3: true,
      crossCountryAggregateRanking: false,
      excludedRegionIds: ["JP-OKI-YAEYAMA"],
      era5LandUsed: false,
      seas5HindcastUsed: false
    }
  };
}
