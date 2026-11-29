#!/usr/bin/env node
import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { rankFiveDayGolfWindows } from "../assets/js/five-day-golf-window-recommender.js";

const SCENARIOS = [
  { id: "no_cold_penalty", label: "不扣低溫分", moderate: 0, severe: 0 },
  { id: "light_cold_penalty", label: "輕度扣分", moderate: 5, severe: 10 },
  { id: "current_cold_penalty", label: "目前設定", moderate: 10, severe: 20 },
  { id: "strong_cold_penalty", label: "較強扣分", moderate: 15, severe: 30 }
];

export function buildColdPenaltySensitivity(source) {
  if (source?.expectedRegions !== 80 || source?.successfulRegions !== 80 || source?.failedRegions !== 0 || !Array.isArray(source.regions) || source.regions.length !== 80) {
    throw new Error("Sensitivity analysis requires a complete 80-region source outlook");
  }
  const results = new Map(SCENARIOS.map(s => [s.id, []]));
  for (const row of source.regions) {
    if (!row?.outlook?.today || !row?.outlook?.periods) throw new Error("Malformed source outlook region: " + row?.subregionId);
    const region = {
      countryCode: row.countryCode,
      subregionId: row.subregionId,
      today: row.outlook.today,
      outlook: row.outlook,
      dailySignals: row.dailySignals || [],
      historicalDays: row.historicalDays || []
    };
    for (const scenario of SCENARIOS) {
      const ranked = rankFiveDayGolfWindows(region, {
        topN: 3, minLeadDay: 17, maxLeadDay: 90,
        coldPenaltyModerate: scenario.moderate,
        coldPenaltySevere: scenario.severe
      });
      for (const month of ranked.monthlyRecommendations) {
        results.get(scenario.id).push({
          countryCode: region.countryCode,
          subregionId: region.subregionId,
          month: month.month,
          status: month.status,
          recommendations: month.recommendations.map(item => ({
            rank: item.rank,
            startDate: item.startDate,
            endDate: item.endDate,
            planningScore: item.planningScore,
            confidence: item.confidence,
            golfDates: item.golfDates
          }))
        });
      }
    }
  }
  for (const scenario of SCENARIOS) {
    if (results.get(scenario.id).length !== 240) throw new Error("Expected 240 region-month buckets for " + scenario.id);
  }
  const baseline = new Map(results.get("current_cold_penalty").map(x => [x.countryCode+"|"+x.subregionId+"|"+x.month,x]));
  const scenarioSummary = SCENARIOS.map(scenario => {
    const buckets = results.get(scenario.id);
    let changedBuckets = 0, changedRankSlots = 0, totalScoreDelta = 0, scorePairs = 0;
    const byCountry = {};
    for (const bucket of buckets) {
      const key = bucket.countryCode+"|"+bucket.subregionId+"|"+bucket.month;
      const current = baseline.get(key);
      const starts = bucket.recommendations.map(x=>x.startDate);
      const currentStarts = current.recommendations.map(x=>x.startDate);
      if (starts.join("|") !== currentStarts.join("|")) changedBuckets++;
      for (let i=0;i<Math.min(bucket.recommendations.length,current.recommendations.length);i++) {
        if (starts[i] !== currentStarts[i]) changedRankSlots++;
        totalScoreDelta += bucket.recommendations[i].planningScore-current.recommendations[i].planningScore;
        scorePairs++;
      }
      const country = byCountry[bucket.countryCode] ||= {buckets:0,changedBuckets:0,rankSlotsChanged:0};
      country.buckets++;
      if (starts.join("|") !== currentStarts.join("|")) country.changedBuckets++;
      country.rankSlotsChanged += starts.filter((date,i)=>date!==currentStarts[i]).length;
    }
    return {
      id: scenario.id, label: scenario.label,
      moderatePenalty: scenario.moderate, severePenalty: scenario.severe,
      comparedWithCurrent: {
        changedRegionMonthBuckets: changedBuckets,
        changedRankSlots: changedRankSlots,
        meanScoreDifferenceAtSameRank: scorePairs ? Number((totalScoreDelta/scorePairs).toFixed(2)) : 0
      },
      byCountry
    };
  });
  const baselineBuckets = results.get("current_cold_penalty");
  const currentScores = baselineBuckets.flatMap(bucket=>bucket.recommendations.map(x=>x.planningScore));
  return {
    schemaVersion: 1,
    audit: "COLD_PENALTY_SENSITIVITY",
    scope: "80 subregions independently; 3 departure months; up to 3 non-overlapping five-day windows per month",
    baseline: {moderatePenalty:10,severePenalty:20,regions:80,regionMonthBuckets:baselineBuckets.length,recommendations:baselineBuckets.reduce((sum,x)=>sum+x.recommendations.length,0)},
    scoreRange: {minimum:Math.min(...currentScores),maximum:Math.max(...currentScores)},
    scenarios: scenarioSummary,
    methodology: [
      "Re-ranks the same 80-region D17-D90 source under four daytime cold-penalty settings.",
      "Rainfall and seasonal model scoring are unchanged; only daytime cold penalties vary.",
      "Overnight minimum temperature does not trigger a golf cold penalty.",
      "Changed rank slots are counted against the current 10/20-point setting.",
      "This is a sensitivity analysis, not a forecast skill score or proof that one penalty is optimal."
    ]
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const source = JSON.parse(await fs.readFile(process.argv[2] || "artifacts/asia-80-region-d17-d90-outlook.json", "utf8"));
  const report = buildColdPenaltySensitivity(source);
  const outputPath = process.argv[3] || "artifacts/asia-80-region-cold-penalty-sensitivity.json";
  await fs.writeFile(outputPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: report.baseline,
    scenarios: report.scenarios.map(s=>({id:s.id,...s.comparedWithCurrent}))
  }));
}
