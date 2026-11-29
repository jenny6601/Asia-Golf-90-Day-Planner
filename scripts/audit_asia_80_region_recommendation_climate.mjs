#!/usr/bin/env node
import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

/**
 * Read-only climate plausibility audit for the 80-region monthly Top 3 report.
 * Flags are screening cues based on ERA5 1991-2020 daily climatology, not
 * operational weather warnings and not calibrated probabilities.
 */
const finite = Number.isFinite;
const mean = values => values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
const round = value => finite(value) ? Number(value.toFixed(1)) : null;

export function buildRecommendationClimateAudit(source, recommendations) {
  if (source?.expectedRegions !== 80 || source?.successfulRegions !== 80 || source?.failedRegions !== 0) {
    throw new Error("Source must contain 80 successful regional outlooks");
  }
  if (recommendations?.totalRegions !== 80 || !Array.isArray(recommendations.regions)) {
    throw new Error("Recommendation report must contain 80 regions");
  }
  const sourceById = new Map(source.regions.map(region => [region.subregionId, region]));
  const rows = [];
  for (const region of recommendations.regions) {
    const sourceRegion = sourceById.get(region.subregionId);
    if (!sourceRegion) throw new Error("Missing source region: " + region.subregionId);
    const historyByDate = new Map((sourceRegion.historicalDays || []).map(day => [day.date, day]));
    for (const month of region.monthlyRecommendations || []) {
      for (const recommendation of month.recommendations || []) {
        const days = recommendation.golfDates.map(date => historyByDate.get(date)).filter(Boolean);
        const rainFrequencyPct = mean(days.map(day => day.rainFrequency).filter(finite));
        const meanDailyRainMm = mean(days.map(day => day.rainMean).filter(finite));
        const meanHighC = mean(days.map(day => day.highMean).filter(finite));
        const meanLowC = mean(days.map(day => day.lowMean).filter(finite));
        const flags = [];
        if (days.length < 3) flags.push("historical_coverage_incomplete");
        if (finite(rainFrequencyPct) && finite(meanDailyRainMm)) {
          if (rainFrequencyPct >= 80 && meanDailyRainMm >= 8) flags.push("very_high_historical_rain_risk");
          else if (rainFrequencyPct >= 65 && meanDailyRainMm >= 5) flags.push("high_historical_rain_risk");
        }
        // Golf is played in daytime. Daily minimum is retained for context,
        // but must not independently trigger a cold-playability flag.
        if (finite(meanHighC) && meanHighC < 5) {
          flags.push("severe_daytime_cold_caution");
        } else if (finite(meanHighC) && meanHighC < 10) {
          flags.push("daytime_cold_caution");
        }
        rows.push({
          countryCode: region.countryCode,
          subregionId: region.subregionId,
          departureMonth: month.month,
          rank: recommendation.rank,
          startDate: recommendation.startDate,
          endDate: recommendation.endDate,
          golfDates: recommendation.golfDates,
          confidence: recommendation.confidence,
          planningScore: recommendation.planningScore,
          historicalCoverageDays: days.length,
          historicalRainFrequencyPct: round(rainFrequencyPct),
          historicalMeanDailyRainMm: round(meanDailyRainMm),
          historicalMeanHighC: round(meanHighC),
          historicalMeanLowC: round(meanLowC),
          flags,
          climateScreen: flags.length ? "caution" : "no_major_flag"
        });
      }
    }
  }
  const byCountry = {};
  for (const row of rows) {
    const item = byCountry[row.countryCode] ||= { windows: 0, cautionWindows: 0, highRainWindows: 0, coldWindows: 0 };
    item.windows++;
    if (row.climateScreen === "caution") item.cautionWindows++;
    if (row.flags.some(flag => flag.includes("rain_risk"))) item.highRainWindows++;
    if (row.flags.some(flag => flag.includes("daytime_cold"))) item.coldWindows++;
  }
  const buckets = new Map();
  for (const row of rows) {
    const key = row.countryCode + "|" + row.subregionId + "|" + row.departureMonth;
    const bucket = buckets.get(key) || {
      countryCode: row.countryCode,
      subregionId: row.subregionId,
      departureMonth: row.departureMonth,
      recommendationCount: 0,
      cautionCount: 0,
      flags: new Set(),
      recommendations: []
    };
    bucket.recommendationCount++;
    if (row.climateScreen === "caution") bucket.cautionCount++;
    row.flags.forEach(flag => bucket.flags.add(flag));
    bucket.recommendations.push({rank: row.rank, startDate: row.startDate, endDate: row.endDate, golfDates: row.golfDates, flags: row.flags});
    buckets.set(key, bucket);
  }
  const monthlyRegions = [...buckets.values()].map(bucket => ({
    countryCode: bucket.countryCode,
    subregionId: bucket.subregionId,
    departureMonth: bucket.departureMonth,
    recommendationCount: bucket.recommendationCount,
    cautionCount: bucket.cautionCount,
    reviewStatus: bucket.cautionCount === 0 ? "no_major_flag" : bucket.cautionCount === bucket.recommendationCount ? "all_recommendations_flagged" : "mixed_caution",
    reviewLabelZh: bucket.cautionCount === 0 ? "未觸發主要歷史氣候警示" : bucket.cautionCount === bucket.recommendationCount ? "三個推薦時段均有氣候風險" : "部分推薦時段有氣候風險",
    userGuidanceZh: bucket.cautionCount === 0
      ? "可優先比較這三個時段；仍須查看出發前短期天氣預報"
      : bucket.cautionCount === bucket.recommendationCount
        ? "三個時段均須審慎評估；建議比較其他月份或相鄰分區"
        : "先比較沒有警示的推薦時段，再評估有警示的日期",
    flags: [...bucket.flags].sort(),
    recommendations: bucket.recommendations
  })).sort((a,b) => a.countryCode.localeCompare(b.countryCode) || a.subregionId.localeCompare(b.subregionId) || a.departureMonth.localeCompare(b.departureMonth));
  const monthlyStatusCounts = monthlyRegions.reduce((acc, bucket) => {
    acc[bucket.reviewStatus] = (acc[bucket.reviewStatus] || 0) + 1;
    return acc;
  }, {});
  const flagged = rows.filter(row => row.climateScreen === "caution").length;
  return {
    schemaVersion: 2,
    audit: "ERA5_1991_2020_RECOMMENDATION_CLIMATE_PLAUSIBILITY",
    purpose: "Read-only screening of recommended golf windows against same-calendar historical climate",
    thresholds: {
      veryHighRain: "rain frequency >=80% AND mean daily rainfall >=8 mm",
      highRain: "rain frequency >=65% AND mean daily rainfall >=5 mm",
      severeDaytimeCold: "mean daily high <5C",
      daytimeCold: "mean daily high <10C",
      note: "Daily minimum temperature is context only; it does not independently trigger a daytime golf caution. Thresholds are screening flags, not calibrated playable-weather probabilities, and do not automatically remove Top 3 candidates."
    },
    totalRegions: recommendations.totalRegions,
    totalWindows: rows.length,
    cautionWindows: flagged,
    noMajorFlagWindows: rows.length - flagged,
    monthlyRegionBuckets: monthlyRegions.length,
    monthlyStatusCounts,
    byCountry,
    monthlyRegions,
    rows
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sourcePath = process.argv[2] || "artifacts/asia-80-region-d17-d90-outlook.json";
  const recommendationPath = process.argv[3] || "artifacts/asia-80-region-golf-recommendations.json";
  const outputPath = process.argv[4] || "artifacts/asia-80-region-recommendation-climate-audit.json";
  const source = JSON.parse(await fs.readFile(sourcePath, "utf8"));
  const recommendations = JSON.parse(await fs.readFile(recommendationPath, "utf8"));
  const report = buildRecommendationClimateAudit(source, recommendations);
  await fs.writeFile(outputPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    totalRegions: report.totalRegions,
    totalWindows: report.totalWindows,
    cautionWindows: report.cautionWindows,
    noMajorFlagWindows: report.noMajorFlagWindows,
    byCountry: report.byCountry
  }));
  
}
