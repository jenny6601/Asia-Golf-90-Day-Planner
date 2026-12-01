#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";

const input = process.argv[2] || "artifacts/asia-80-region-d17-d90-outlook.json";
const outputDir = process.argv[3] || "artifacts/forecast-archive";
const report = JSON.parse(fs.readFileSync(input, "utf8"));
if (report.successfulRegions !== 80 || report.failedRegions !== 0) throw new Error("Forecast snapshot requires 80/80 complete regions");
if (report.dailyHorizonCoverage?.expectedRecords !== 5920 || report.dailyHorizonCoverage?.actualRecords !== 5920) {
  throw new Error("Forecast snapshot requires exactly 5,920 D17-D90 records");
}
const regions = report.regions.map(region => {
  if (!Array.isArray(region.dailyOutlook) || region.dailyOutlook.length !== 74) throw new Error("Daily rows missing for " + region.subregionId);
  for (let i = 0; i < 74; i++) if (region.dailyOutlook[i].lead !== i + 17) throw new Error("Lead sequence invalid for " + region.subregionId);
  return {
    countryCode: region.countryCode,
    subregionId: region.subregionId,
    issueDateLocal: region.outlook?.today || null,
    periods: (region.outlook?.periods || []).map(period => ({
      startDate: period.startDate, endDate: period.endDate,
      leadStart: period.leadStart, leadEnd: period.leadEnd,
      periodType: period.periodType, modelFamily: period.modelFamily,
      historical: period.historical, seasonal: period.seasonal,
      interpretation: period.interpretation
    })),
    dailySignals: region.dailySignals || [],
    daily: region.dailyOutlook.map(row => ({
      date: row.date, lead: row.lead, band: row.band,
      highEstimateC: row.highEstimate, lowEstimateC: row.lowEstimate,
      feelsLikeMinEstimateC: row.feelsLikeMinEstimateC,
      feelsLikeMaxEstimateC: row.feelsLikeMaxEstimateC,
      rainEstimateMm: row.rainEstimate,
      rainChanceEstimate: row.rainChanceEstimate,
      rainChanceLabel: row.rainChanceLabel,
      rainP10ReferenceMm: row.rainP10Estimate,
      rainP90ReferenceMm: row.rainP90Estimate,
      temperatureReference: row.temperatureUncertainty,
      weather: row.weather, weatherCode: row.code,
      historical: {
        sampleYears: row.historical?.sampleYears,
        rainSampleYears: row.historical?.rainSampleYears,
        temperatureSampleYears: row.historical?.temperatureSampleYears,
        rainFrequencyPct: row.historical?.rainFrequency,
        rainMeanMm: row.historical?.rainMean,
        highMeanC: row.historical?.highMean,
        lowMeanC: row.historical?.lowMean,
        snowfallDayFrequencyPct: row.historical?.snowfallDayFrequency
      },
      seasonal: {
        temperatureAnomalyC: row.seasonal?.temperatureAnomaly,
        temperatureHighAnomalyC: row.seasonal?.temperatureHighAnomaly,
        temperatureLowAnomalyC: row.seasonal?.temperatureLowAnomaly,
        temperatureAdjustmentMethod: row.seasonal?.temperatureAdjustmentMethod,
        precipitationAnomalyMm: row.seasonal?.precipitationAnomaly,
        precipitationEfi: row.seasonal?.precipitationEfi,
        rainMultiplier: row.seasonal?.rainMultiplier,
        rainMultiplierAvailable: row.seasonal?.rainMultiplierAvailable,
        weeklySignalDate: row.seasonal?.weeklyDate,
        weeklyWeight: row.seasonal?.weeklyWeight,
        evidenceCount: row.seasonal?.evidenceCount
      },
      confidence: row.confidence,
      confidenceScore: row.confidenceScore,
      confidenceNote: row.confidenceNote,
      confidenceScoreMeaning: row.confidenceScoreMeaning,
      sourceType: row.sourceType,
      fieldQuality: row.fieldQuality
    }))
  };
});
const issueDateUTC = String(report.generatedAt).slice(0, 10);
const snapshot = {
  schemaVersion: 1,
  snapshotType: "immutable-eight-country-d17-d90-daily-forecast",
  issueDateUTC,
  generatedAt: report.generatedAt,
  provider: report.provider,
  seasonalModel: report.seasonalModel,
  dailyModel: report.dailyModel,
  historicalBaseline: report.historicalBaseline,
  forecastHorizon: "D17-D90",
  regionCount: regions.length,
  recordCount: regions.reduce((sum, region) => sum + region.daily.length, 0),
  interpretation: "Long-range daily trend estimates, not deterministic daily forecasts. Confidence score indicates evidence coverage, not forecast accuracy.",
  regions
};
const json = JSON.stringify(snapshot);
const compressed = zlib.gzipSync(Buffer.from(json), { level: 9 });
const fileName = issueDateUTC + ".json.gz";
fs.mkdirSync(outputDir, { recursive: true });
fs.writeFileSync(path.join(outputDir, fileName), compressed);
const manifest = {
  schemaVersion: 1, issueDateUTC, generatedAt: report.generatedAt, fileName,
  sha256: crypto.createHash("sha256").update(compressed).digest("hex"),
  compressedBytes: compressed.length, uncompressedBytes: Buffer.byteLength(json),
  regionCount: regions.length, recordCount: snapshot.recordCount,
  forecastHorizon: "D17-D90", model: "ECMWF EC46 weekly + SEAS5 monthly",
  baseline: "ERA5 1991-2020"
};
fs.writeFileSync(path.join(outputDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(JSON.stringify(manifest));
