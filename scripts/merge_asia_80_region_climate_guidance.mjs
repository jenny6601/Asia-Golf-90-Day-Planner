#!/usr/bin/env node
import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

export function mergeClimateGuidance(recommendationReport, climateAudit) {
  if (recommendationReport?.totalRegions !== 80 || !Array.isArray(recommendationReport.regions)) {
    throw new Error("Recommendation report must contain 80 regions");
  }
  if (climateAudit?.totalRegions !== 80 || !Array.isArray(climateAudit.monthlyRegions)) {
    throw new Error("Climate audit must contain 80-region monthly guidance");
  }
  const index = new Map(climateAudit.monthlyRegions.map(item =>
    [item.countryCode + "|" + item.subregionId + "|" + item.departureMonth, item]
  ));
  let matchedBuckets = 0;
  let matchedRecommendations = 0;
  const regions = recommendationReport.regions.map(region => ({
    ...region,
    monthlyRecommendations: (region.monthlyRecommendations || []).map(month => {
      const key = region.countryCode + "|" + region.subregionId + "|" + month.month;
      const guidance = index.get(key);
      if (!guidance) throw new Error("Missing climate guidance for " + key);
      matchedBuckets++;
      const recommendations = (month.recommendations || []).map(recommendation => {
        const auditRow = guidance.recommendations.find(item =>
          item.rank === recommendation.rank && item.startDate === recommendation.startDate
        );
        if (!auditRow) throw new Error("Missing climate audit row for " + key + " rank " + recommendation.rank);
        matchedRecommendations++;
        return {
          ...recommendation,
          climateRiskFlags: auditRow.flags,
          climateRiskLevel: auditRow.flags.some(flag => flag.includes("very_high") || flag.includes("severe"))
            ? "high"
            : auditRow.flags.length ? "caution" : "no_major_flag"
        };
      });
      return {
        ...month,
        climateReviewStatus: guidance.reviewStatus,
        climateReviewLabelZh: guidance.reviewLabelZh,
        climateUserGuidanceZh: guidance.userGuidanceZh,
        recommendations
      };
    })
  }));
  if (matchedBuckets !== climateAudit.monthlyRegionBuckets) {
    throw new Error("Monthly bucket mismatch: matched " + matchedBuckets + " vs audit " + climateAudit.monthlyRegionBuckets);
  }
  if (matchedRecommendations !== climateAudit.totalWindows) {
    throw new Error("Recommendation mismatch: matched " + matchedRecommendations + " vs audit " + climateAudit.totalWindows);
  }
  return {
    schemaVersion: 1,
    product: "ASIA_80_REGION_MONTHLY_TOP3_WITH_CLIMATE_GUIDANCE",
    source: {
      recommendationSchemaVersion: recommendationReport.schemaVersion,
      climateAuditSchemaVersion: climateAudit.schemaVersion,
      climateBaseline: climateAudit.audit
    },
    totalRegions: recommendationReport.totalRegions,
    monthlyRegionBuckets: matchedBuckets,
    totalRecommendations: matchedRecommendations,
    climateStatusCounts: climateAudit.monthlyStatusCounts,
    regions
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const recommendations = JSON.parse(await fs.readFile(process.argv[2] || "artifacts/asia-80-region-golf-recommendations.json", "utf8"));
  const audit = JSON.parse(await fs.readFile(process.argv[3] || "artifacts/asia-80-region-recommendation-climate-audit.json", "utf8"));
  const output = mergeClimateGuidance(recommendations, audit);
  const outputPath = process.argv[4] || "artifacts/asia-80-region-monthly-top3-with-climate-guidance.json";
  await fs.writeFile(outputPath, JSON.stringify(output, null, 2));
  console.log(JSON.stringify({
    totalRegions: output.totalRegions,
    monthlyRegionBuckets: output.monthlyRegionBuckets,
    totalRecommendations: output.totalRecommendations,
    climateStatusCounts: output.climateStatusCounts
  }));
}
