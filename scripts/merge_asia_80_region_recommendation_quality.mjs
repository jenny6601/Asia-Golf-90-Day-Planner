#!/usr/bin/env node
import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

export function mergeRecommendationQuality(climateMergedReport, qualityAudit) {
  if (climateMergedReport?.totalRegions !== 80 || !Array.isArray(climateMergedReport.regions)) {
    throw new Error("Climate-merged report must contain 80 regions");
  }
  if (qualityAudit?.totalRegions !== 80 || qualityAudit?.monthlyRegionBuckets !== 240 ||
      qualityAudit?.totalRecommendations !== 720 || !Array.isArray(qualityAudit.monthlyRegions)) {
    throw new Error("Quality audit must contain 80 regions, 240 buckets and 720 recommendations");
  }
  const index = new Map(qualityAudit.monthlyRegions.map(row =>
    [row.countryCode + "|" + row.subregionId + "|" + row.departureMonth, row]
  ));
  let matchedBuckets = 0, matchedRecommendations = 0;
  const regions = climateMergedReport.regions.map(region => ({
    ...region,
    monthlyRecommendations: region.monthlyRecommendations.map(month => {
      const key = region.countryCode + "|" + region.subregionId + "|" + month.month;
      const quality = index.get(key);
      if (!quality) throw new Error("Missing quality bucket " + key);
      matchedBuckets++;
      const recommendations = month.recommendations.map(item => {
        const audited = quality.recommendations.find(row =>
          row.rank === item.rank && row.startDate === item.startDate
        );
        if (!audited) throw new Error("Missing quality recommendation " + key + " rank " + item.rank);
        matchedRecommendations++;
        return {
          ...item,
          qualityScoreBand: audited.scoreBand,
          qualityScoreLabelZh: audited.scoreLabelZh
        };
      });
      return {
        ...month,
        qualityStatus: quality.qualityStatus,
        qualityLabelZh: quality.qualityLabelZh,
        qualityUserGuidanceZh: quality.userGuidanceZh,
        qualityCounts: {
          veryLowScore: quality.veryLowScoreCount,
          lowScore: quality.lowScoreCount,
          highRisk: quality.highRiskCount,
          limitedEvidence: quality.limitedEvidenceCount
        },
        recommendations
      };
    })
  }));
  if (matchedBuckets !== 240 || matchedBuckets !== qualityAudit.monthlyRegionBuckets) {
    throw new Error("Quality bucket join mismatch: " + matchedBuckets);
  }
  if (matchedRecommendations !== 720 || matchedRecommendations !== qualityAudit.totalRecommendations) {
    throw new Error("Quality recommendation join mismatch: " + matchedRecommendations);
  }
  return {
    ...climateMergedReport,
    product: "ASIA_80_REGION_MONTHLY_TOP3_CLIMATE_AND_QUALITY",
    qualityAudit: {
      schemaVersion: qualityAudit.schemaVersion,
      audit: qualityAudit.audit,
      thresholds: qualityAudit.thresholds,
      statusCounts: qualityAudit.statusCounts,
      scoreBandCounts: qualityAudit.scoreBandCounts,
      byCountry: qualityAudit.byCountry
    },
    qualityStatusCounts: qualityAudit.statusCounts,
    regions
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const merged = JSON.parse(await fs.readFile(process.argv[2] || "artifacts/asia-80-region-monthly-top3-with-climate-guidance.json", "utf8"));
  const quality = JSON.parse(await fs.readFile(process.argv[3] || "artifacts/asia-80-region-recommendation-quality-audit.json", "utf8"));
  const output = mergeRecommendationQuality(merged, quality);
  const outputPath = process.argv[4] || "artifacts/asia-80-region-monthly-top3-final.json";
  await fs.writeFile(outputPath, JSON.stringify(output, null, 2));
  console.log(JSON.stringify({
    totalRegions: output.totalRegions,
    monthlyRegionBuckets: output.monthlyRegionBuckets,
    totalRecommendations: output.totalRecommendations,
    climateStatusCounts: output.climateStatusCounts,
    qualityStatusCounts: output.qualityStatusCounts
  }));
}
