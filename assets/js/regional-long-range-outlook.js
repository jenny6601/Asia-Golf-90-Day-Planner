import { buildWeeklySeasonalOutlook } from "./weekly-seasonal-outlook.js";
import { buildMonthlySeasonalOutlook } from "./monthly-seasonal-outlook.js";

/**
 * Unified D17-D90 regional long-range outlook contract.
 * It joins weekly EC46 and monthly SEAS5 summaries without downscaling either
 * model product into daily forecast values.
 */
export function buildRegionalLongRangeOutlook(seasonalPayload, historicalDays = [], today) {
  const weekly = buildWeeklySeasonalOutlook(seasonalPayload, historicalDays, today);
  const monthly = buildMonthlySeasonalOutlook(seasonalPayload, historicalDays, today);
  const periods = [
    ...weekly.map(period => ({ ...period, horizon: "D17-D45", periodType: "weekly", modelFamily: "ECMWF EC46" })),
    ...monthly.map(period => ({ ...period, horizon: "D46-D90", periodType: "monthly", modelFamily: "ECMWF SEAS5" }))
  ].sort((a, b) => a.leadStart - b.leadStart);
  const covered = new Set();\n  let overlappingDays = 0;\n  for (const period of periods) {\n    for (let date = period.startDate; date <= period.endDate; ) {\n      if (covered.has(date)) overlappingDays++;\n      covered.add(date);\n      const d = new Date(date + "T12:00:00Z");\n      d.setUTCDate(d.getUTCDate() + 1);\n      date = d.toISOString().slice(0, 10);\n    }\n  }\n  const coveredDays = covered.size;
  const expectedDays = 74;
  const byHorizon = {
    D17_D45: {
      expectedDays: 29,
      representedDays: weekly.reduce((sum, period) => sum + period.dayCount, 0),
      periodCount: weekly.length
    },
    D46_D90: {
      expectedDays: 45,
      representedDays: monthly.reduce((sum, period) => sum + period.dayCount, 0),
      periodCount: monthly.length
    }
  };
  return {
    schemaVersion: 1,
    today,
    sourcePolicy: "EC46 weekly D17-D45; SEAS5 monthly D46-D90; ERA5 1991-2020 same-calendar climatology",
    interpretation: "區域長期趨勢參考，不是逐日確定性預報，也不是逐日降雨機率",
    periods,
    coverage: {
      expectedDays,
      representedDays: coveredDays,
      missingDays: Math.max(0, expectedDays - coveredDays),
      complete: coveredDays === expectedDays && overlappingDays === 0,\n      overlappingDays,
      byHorizon
    }
  };
}
