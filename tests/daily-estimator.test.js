import test from "node:test";
import assert from "node:assert/strict";
import { estimateRegionalDailyOutlook } from "../assets/js/daily-estimator.js";

const normal = {
  sampleYears: 24, highMeanC: 24, lowMeanC: 17,
  highStdC: 2.1, lowStdC: 1.8, wetDayFrequencyPct: 38
};
const weekly = { temperatureAnomalyC: 1.2, wetDayFrequencyAnomalyPp: 8 };
const monthly = { temperatureAnomalyC: -0.8, wetDayFrequencyAnomalyPp: -5 };

test("D17-D41 applies weekly anomalies to a daily climatological baseline", () => {
  const row = estimateRegionalDailyOutlook({
    dateLocal: "2026-12-17", leadDay: 17, climateNormal: normal, weeklySignal: weekly
  });
  assert.equal(row.horizonBand, "D17-D41");
  assert.equal(row.highEstimate, 25.2);
  assert.equal(row.lowEstimate, 18.2);
  assert.equal(row.wetDayFrequencyEstimatePct, 46);
  assert.equal(row.dailyRainProbabilityPct, null);
  assert.equal(row.precipitationAmountEstimateMm, null);
  assert.equal(row.confidence, "low");
});

test("D46-D90 uses monthly anomalies and lower confidence", () => {
  const row = estimateRegionalDailyOutlook({
    dateLocal: "2027-01-15", leadDay: 46, climateNormal: normal, monthlySignal: monthly
  });
  assert.equal(row.horizonBand, "D46-D90");
  assert.equal(row.highEstimate, 23.2);
  assert.equal(row.lowEstimate, 16.2);
  assert.equal(row.wetDayFrequencyEstimatePct, 33);
  assert.equal(row.confidence, "very-low");
  assert.equal(row.uncertainty.calibrated, false);
});

test("weekly signal cannot be substituted for monthly signal in D46-D90", () => {
  const row = estimateRegionalDailyOutlook({
    dateLocal: "2027-01-15", leadDay: 46, climateNormal: normal, weeklySignal: weekly
  });
  assert.equal(row.highEstimate, 24);
  assert.equal(row.wetDayFrequencyEstimatePct, 38);
  assert.ok(row.missingInputs.includes("monthly-anomaly-signal"));
});

test("monthly signal cannot be substituted for weekly signal in D17-D41", () => {
  const row = estimateRegionalDailyOutlook({
    dateLocal: "2026-12-17", leadDay: 17, climateNormal: normal, monthlySignal: monthly
  });
  assert.equal(row.highEstimate, 24);
  assert.ok(row.missingInputs.includes("weekly-anomaly-signal"));
});

test("missing climate values remain null and no rain amount or daily probability is fabricated", () => {
  const row = estimateRegionalDailyOutlook({
    dateLocal: "2026-12-17", leadDay: 17,
    climateNormal: { sampleYears: 0 }, weeklySignal: weekly
  });
  assert.equal(row.highEstimate, null);
  assert.equal(row.lowEstimate, null);
  assert.equal(row.wetDayFrequencyEstimatePct, null);
  assert.equal(row.precipitationAmountEstimateMm, null);
  assert.equal(row.dailyRainProbabilityPct, null);
  assert.equal(row.status, "unavailable");
});

test("wet-day frequency and its uncertainty range stay within 0..100", () => {
  const row = estimateRegionalDailyOutlook({
    dateLocal: "2026-12-17", leadDay: 17,
    climateNormal: { ...normal, wetDayFrequencyPct: 96 },
    weeklySignal: { wetDayFrequencyAnomalyPp: 30 }
  });
  assert.equal(row.wetDayFrequencyEstimatePct, 100);
  assert.deepEqual(row.uncertainty.wetDayFrequencyRangePct, [80, 100]);
});

test("temperature anomaly is bounded and uncertainty expands with lead time", () => {
  const d17 = estimateRegionalDailyOutlook({
    dateLocal: "2026-12-17", leadDay: 17, climateNormal: normal,
    weeklySignal: { temperatureAnomalyC: 99 }
  });
  const d45 = estimateRegionalDailyOutlook({
    dateLocal: "2027-01-10", leadDay: 41, climateNormal: normal,
    weeklySignal: { temperatureAnomalyC: 99 }
  });
  assert.equal(d17.highEstimate, 29);
  assert.ok(d45.uncertainty.temperatureHighRangeC[1] >
    d17.uncertainty.temperatureHighRangeC[1]);
});

test("EC46 EFI produces only qualitative wet/dry tendency", () => {
  const wet = estimateRegionalDailyOutlook({
    dateLocal: "2026-12-17", leadDay: 17, climateNormal: normal, weeklySignal: { precipitationEfi: 0.7 }
  });
  const dry = estimateRegionalDailyOutlook({
    dateLocal: "2026-12-17", leadDay: 17, climateNormal: normal, weeklySignal: { precipitationEfi: -0.6 }
  });
  assert.equal(wet.precipitationTendency, "偏濕");
  assert.equal(dry.precipitationTendency, "偏乾");
  assert.equal(wet.precipitationAmountEstimateMm, null);
  assert.equal(wet.dailyRainProbabilityPct, null);
});

test("D42-D45 uses a supplied transition signal and keeps low confidence", () => {
  const bridgeSignal = {
    temperatureAnomalyC: 0.7,
    wetDayFrequencyAnomalyPp: 2.75,
    precipitationEfi: 0.2,
    blendWeights: { weekly: 0.75, monthly: 0.25 },
    sourceCoverage: "dual-source"
  };
  const row = estimateRegionalDailyOutlook({
    dateLocal: "2027-01-11", leadDay: 42, climateNormal: normal, bridgeSignal
  });
  assert.equal(row.horizonBand, "D42-D45-BRIDGE");
  assert.equal(row.highEstimate, 24.7);
  assert.equal(row.lowEstimate, 17.7);
  assert.equal(row.wetDayFrequencyEstimatePct, 40.8);
  assert.equal(row.confidence, "low");
  assert.equal(row.transitionBlend.weeklyWeight, 0.75);
  assert.equal(row.transitionBlend.monthlyWeight, 0.25);
  assert.equal(row.dailyRainProbabilityPct, null);
  assert.equal(row.precipitationAmountEstimateMm, null);
  assert.throws(() => estimateRegionalDailyOutlook({
    dateLocal: "2027-01-11", leadDay: 42, climateNormal: normal
  }), /bridgeSignal is required/);
});
test("rejects dates and lead days outside the estimator contract", () => {
  assert.throws(() => estimateRegionalDailyOutlook({
    dateLocal: "2026-02-30", leadDay: 17, climateNormal: normal, weeklySignal: weekly
  }), /valid YYYY-MM-DD/);
  assert.throws(() => estimateRegionalDailyOutlook({
    dateLocal: "2026-12-17", leadDay: 16, climateNormal: normal, weeklySignal: weekly
  }), /D17-D90/);
});
