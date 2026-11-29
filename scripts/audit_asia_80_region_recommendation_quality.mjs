#!/usr/bin/env node
import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

/**
 * Read-only recommendation quality audit.
 * Score bands are relative heuristic labels, not calibrated playable-weather probabilities.
 */
const scoreBand = score => score < 20 ? "very_low" : score < 40 ? "low" : score < 60 ? "middle" : "higher";
const scoreLabelZh = band => ({
  very_low: "極低分：不宜視為良好推薦",
  low: "偏低分：需審慎比較",
  middle: "中間分數：仍須查看短期預報",
  higher: "相對較高分：不代表保證適打"
})[band];

export function buildRecommendationQualityAudit(report) {
  if (report?.totalRegions !== 80 || !Array.isArray(report.regions) || report.regions.length !== 80) {
    throw new Error("Quality audit requires exactly 80 regions");
  }
  const rows = [];
  const byCountry = {};
  for (const region of report.regions) {
    if (!Array.isArray(region.monthlyRecommendations)) throw new Error("Missing monthly recommendations for " + region.subregionId);
    for (const month of region.monthlyRecommendations) {
      if (!Array.isArray(month.recommendations) || month.recommendations.length !== 3) {
        throw new Error("Expected exactly three recommendations for " + region.subregionId + " " + month.month);
      }
      const recommendations = month.recommendations.map(item => {
        if (!Number.isFinite(item.planningScore) || !["有限","中等","較完整"].includes(item.confidence)) {
          throw new Error("Invalid score or evidence confidence for " + region.subregionId + " " + month.month);
        }
        const band = scoreBand(item.planningScore);
        const risk = item.climateRiskLevel || "unknown";
        return {
          rank: item.rank,
          startDate: item.startDate,
          endDate: item.endDate,
          planningScore: item.planningScore,
          scoreBand: band,
          scoreLabelZh: scoreLabelZh(band),
          climateRiskLevel: risk,
          climateRiskFlags: item.climateRiskFlags || [],
          confidence: item.confidence
        };
      });
      const veryLowCount = recommendations.filter(x => x.scoreBand === "very_low").length;
      const lowCount = recommendations.filter(x => x.scoreBand === "low").length;
      const highRiskCount = recommendations.filter(x => x.climateRiskLevel === "high").length;
      const limitedEvidenceCount = recommendations.filter(x => x.confidence === "有限").length;
      let qualityStatus, qualityLabelZh, userGuidanceZh;
      if (veryLowCount === 3 || highRiskCount === 3) {
        qualityStatus = "no_clear_window";
        qualityLabelZh = "目前沒有明顯適合時段";
        userGuidanceZh = "三個候選時段分數極低或均有高風險；建議比較其他月份或相鄰分區，不宜只因排名前三就安排";
      } else if (veryLowCount > 0 || lowCount > 0 || highRiskCount > 0 || limitedEvidenceCount > 0) {
        qualityStatus = "caution";
        qualityLabelZh = "有條件的候選時段";
        userGuidanceZh = "請比較各時段分數、氣候風險及資料可信度；出發前仍須以短期預報確認";
      } else {
        qualityStatus = "compare_options";
        qualityLabelZh = "可比較的候選時段";
        userGuidanceZh = "三個候選時段沒有低分或高風險標記；仍非適打保證，需查看出發前短期預報";
      }
      const row = {
        countryCode: region.countryCode,
        subregionId: region.subregionId,
        departureMonth: month.month,
        recommendationCount: recommendations.length,
        veryLowScoreCount: veryLowCount,
        lowScoreCount: lowCount,
        highRiskCount,
        limitedEvidenceCount,
        qualityStatus,
        qualityLabelZh,
        userGuidanceZh,
        recommendations
      };
      rows.push(row);
      const country = byCountry[region.countryCode] ||= {
        regionMonthBuckets: 0, noClearWindow: 0, caution: 0, compareOptions: 0,
        veryLowScoreRecommendations: 0, lowScoreRecommendations: 0, highRiskRecommendations: 0
      };
      country.regionMonthBuckets++;
      if (qualityStatus === "no_clear_window") country.noClearWindow++;
      else if (qualityStatus === "caution") country.caution++;
      else country.compareOptions++;
      country.veryLowScoreRecommendations += veryLowCount;
      country.lowScoreRecommendations += lowCount;
      country.highRiskRecommendations += highRiskCount;
    }
  }
  if (rows.length !== 240) throw new Error("Expected 240 region-month quality rows; received " + rows.length);
  const all = rows.flatMap(row => row.recommendations);
  const statusCounts = rows.reduce((acc,row) => {
    acc[row.qualityStatus] = (acc[row.qualityStatus] || 0) + 1;
    return acc;
  }, {});
  const scoreBandCounts = all.reduce((acc,item) => {
    acc[item.scoreBand] = (acc[item.scoreBand] || 0) + 1;
    return acc;
  }, {});
  return {
    schemaVersion: 1,
    audit: "ASIA_80_REGION_MONTHLY_RECOMMENDATION_QUALITY",
    purpose: "Read-only quality labels to distinguish the relative Top 3 from months with no clearly suitable option",
    thresholds: {
      veryLow: "planningScore <20",
      low: "planningScore >=20 and <40",
      middle: "planningScore >=40 and <60",
      higher: "planningScore >=60",
      noClearWindow: "all three recommendations have score <20 OR all three have high climate risk",
      caution: "at least one low/very-low score, high climate risk, or limited evidence",
      note: "Planning score and labels are heuristic screening aids, not calibrated playable-weather probabilities."
    },
    totalRegions: 80,
    monthlyRegionBuckets: rows.length,
    totalRecommendations: all.length,
    scoreBandCounts,
    statusCounts,
    byCountry,
    monthlyRegions: rows
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = JSON.parse(await fs.readFile(process.argv[2] || "artifacts/asia-80-region-monthly-top3-with-climate-guidance.json", "utf8"));
  const output = buildRecommendationQualityAudit(input);
  const outputPath = process.argv[3] || "artifacts/asia-80-region-recommendation-quality-audit.json";
  await fs.writeFile(outputPath, JSON.stringify(output, null, 2));
  console.log(JSON.stringify({
    totalRegions: output.totalRegions,
    monthlyRegionBuckets: output.monthlyRegionBuckets,
    totalRecommendations: output.totalRecommendations,
    scoreBandCounts: output.scoreBandCounts,
    statusCounts: output.statusCounts,
    byCountry: output.byCountry
  }));
}
