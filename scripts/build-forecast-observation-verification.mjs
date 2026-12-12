#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const snapshotDir = path.join(root, "data/eight-country-forecast-snapshots");
const observationPath = path.join(root, "data/observation-stations/daily-pilot/observation-latest.json");
const outputDir = path.join(root, "data/observation-stations/forecast-verification");
const finite = value => typeof value === "number" && Number.isFinite(value);
const dayDiff = (from, to) => Math.round((Date.parse(to + "T12:00:00Z") - Date.parse(from + "T12:00:00Z")) / 86400000);
const leadBand = lead => lead <= 3 ? "D01-D03" : lead <= 7 ? "D04-D07" : lead <= 15 ? "D08-D15" : "D16+";

function validObservation(row, element) {
  const value = row?.[element];
  return value?.valid === true && finite(value.value) && !String(value.qflag || "").trim();
}

function summarize(values) {
  if (!values.length) return { n: 0, mae: null, bias: null };
  const errors = values.map(row => row.forecast - row.observed);
  return {
    n: values.length,
    mae: Number((errors.reduce((sum, value) => sum + Math.abs(value), 0) / errors.length).toFixed(3)),
    bias: Number((errors.reduce((sum, value) => sum + value, 0) / errors.length).toFixed(3))
  };
}

function summarizeRainEvents(rows) {
  const valid = rows.filter(row => finite(row.forecastMm) && finite(row.observedMm));
  const tp = valid.filter(row => row.forecastMm > 1 && row.observedMm > 1).length;
  const fp = valid.filter(row => row.forecastMm > 1 && row.observedMm <= 1).length;
  const fn = valid.filter(row => row.forecastMm <= 1 && row.observedMm > 1).length;
  const tn = valid.length - tp - fp - fn;
  const probabilities = valid.filter(row => finite(row.rainProbabilityPct) && row.rainProbabilityPct >= 0 && row.rainProbabilityPct <= 100);
  const brier = probabilities.length
    ? Number((probabilities.reduce((sum, row) => {
      const p = row.rainProbabilityPct / 100;
      const observed = row.observedMm > 1 ? 1 : 0;
      return sum + (p - observed) ** 2;
    }, 0) / probabilities.length).toFixed(4))
    : null;
  return {
    n: valid.length,
    thresholdMm: 1,
    hits: tp, falseAlarms: fp, misses: fn, correctNegatives: tn,
    precision: tp + fp ? Number((tp / (tp + fp)).toFixed(3)) : null,
    recall: tp + fn ? Number((tp / (tp + fn)).toFixed(3)) : null,
    brierScore: brier,
    brierSampleCount: probabilities.length
  };
}

export function buildForecastObservationVerification(snapshotReports, observationReport) {
  if (!Array.isArray(snapshotReports) || !observationReport || !Array.isArray(observationReport.results)) {
    throw new TypeError("snapshotReports and observationReport.results are required");
  }
  const observationsByRegion = new Map(observationReport.results.map(row => [row.subregionId, row]));
  const selected = new Map();
  for (const report of snapshotReports) {
    for (const record of report.records || []) {
      if (record.scopeStatus !== "included" || !record.snapshot) continue;
      const snap = record.snapshot;
      const asOf = snap.geography?.asOfLocalDate || record.asOfLocalDate;
      const key = record.subregionId + "|" + asOf;
      const prior = selected.get(key);
      if (!prior || String(snap.retrievedAt || "") > String(prior.snapshot.retrievedAt || "")) {
        selected.set(key, { record, snapshot: snap, asOf });
      }
    }
  }

  const pairs = [];
  for (const { record, snapshot, asOf } of selected.values()) {
    const observedRegion = observationsByRegion.get(record.subregionId);
    if (!observedRegion) continue;
    const station = observedRegion.station || {};
    const daily = snapshot.forecast?.daily || {};
    const dates = daily.time || [];
    const fields = daily.fields || {};
    for (let index = 0; index < dates.length; index++) {
      const targetDate = dates[index];
      const leadDays = dayDiff(asOf, targetDate);
      if (!Number.isFinite(leadDays) || leadDays < 1) continue;
      const actual = observedRegion.observations?.[targetDate];
      if (!actual) continue;
      const forecast = {
        precipitationMm: fields.precipitation_sum?.[index],
        precipitationProbabilityPct: fields.precipitation_probability_max?.[index],
        temperatureMaxC: fields.temperature_2m_max?.[index],
        temperatureMinC: fields.temperature_2m_min?.[index]
      };
      const observed = {
        precipitationMm: validObservation(actual, "PRCP") ? actual.PRCP.value : null,
        temperatureMaxC: validObservation(actual, "TMAX") ? actual.TMAX.value : null,
        temperatureMinC: validObservation(actual, "TMIN") ? actual.TMIN.value : null
      };
      const rainValid = finite(forecast.precipitationMm) && finite(observed.precipitationMm);
      const tmaxValid = finite(forecast.temperatureMaxC) && finite(observed.temperatureMaxC);
      const tminValid = finite(forecast.temperatureMinC) && finite(observed.temperatureMinC);
      if (!rainValid && !tmaxValid && !tminValid) continue;
      pairs.push({
        countryCode: record.countryCode,
        subregionId: record.subregionId,
        forecastProvider: snapshot.forecast?.provider || "unknown",
        forecastAsOfLocalDate: asOf,
        forecastRetrievedAt: snapshot.retrievedAt || null,
        targetDate,
        leadDays,
        leadBand: leadBand(leadDays),
        station: {
          stationId: station.stationId || null,
          name: station.name || null,
          distanceKm: finite(station.distanceKm) ? station.distanceKm : null,
          qualityTier: station.qualityTier || "unknown",
          approvalStatus: station.approvalStatus || "not-approved"
        },
        forecast,
        observed,
        validMetrics: { precipitation: rainValid, temperatureMax: tmaxValid, temperatureMin: tminValid }
      });
    }
  }

  const uniquePairs = [...new Map(pairs.map(pair => [
    [pair.subregionId, pair.forecastAsOfLocalDate, pair.targetDate].join("|"), pair
  ])).values()].sort((a, b) =>
    a.countryCode.localeCompare(b.countryCode) ||
    a.subregionId.localeCompare(b.subregionId) ||
    a.targetDate.localeCompare(b.targetDate) ||
    a.leadDays - b.leadDays
  );

  const groups = new Map();
  for (const pair of uniquePairs) {
    const key = pair.countryCode + "|" + pair.subregionId + "|" + pair.leadBand;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(pair);
  }
  const regionalSummaries = [];
  for (const [key, rows] of groups) {
    const [countryCode, subregionId, band] = key.split("|");
    const first = rows[0];
    regionalSummaries.push({
      countryCode, subregionId, leadBand: band,
      station: first.station,
      samplePairs: rows.length,
      precipitation: summarize(rows.filter(row => row.validMetrics.precipitation).map(row => ({
        forecast: row.forecast.precipitationMm, observed: row.observed.precipitationMm
      }))),
      rainEvents: summarizeRainEvents(rows.filter(row => row.validMetrics.precipitation).map(row => ({
        forecastMm: row.forecast.precipitationMm,
        observedMm: row.observed.precipitationMm,
        rainProbabilityPct: row.forecast.precipitationProbabilityPct
      }))),
      temperatureMax: summarize(rows.filter(row => row.validMetrics.temperatureMax).map(row => ({
        forecast: row.forecast.temperatureMaxC, observed: row.observed.temperatureMaxC
      }))),
      temperatureMin: summarize(rows.filter(row => row.validMetrics.temperatureMin).map(row => ({
        forecast: row.forecast.temperatureMinC, observed: row.observed.temperatureMinC
      })))
    });
  }

  const regionIdsWithPairs = new Set(uniquePairs.map(row => row.subregionId));
  const regionIdsWithRecentObs = observationReport.results
    .filter(row => row.status === "downloaded-with-recent-observations")
    .map(row => row.subregionId);
  return {
    schemaVersion: 1,
    reportType: "eight-country-forecast-observation-pilot",
    generatedAt: new Date().toISOString(),
    forecastSource: "Open-Meteo Forecast API archived daily snapshots",
    observationSource: "NOAA NCEI GHCN-Daily",
    scope: "Eight representative subregions only; diagnostic station candidates; no production forecast changes.",
    rules: {
      forecastIssueTime: "Provider issue time is unavailable; forecastAsOfLocalDate and retrievedAt are retained separately.",
      leadDay: "Only target dates after the snapshot's local as-of date are evaluated.",
      observationQuality: "Only valid unflagged GHCN values are used; missing/flagged values are excluded, not imputed.",
      rainEventThresholdMm: 1,
      stationApproval: "No station is approved by this pilot. Distance and record-quality tier remain visible.",
      metrics: "Rain amount MAE/bias, >1 mm wet-day contingency, precipitation-probability Brier score, and TMAX/TMIN MAE/bias."
    },
    coverage: {
      forecastSnapshotFiles: snapshotReports.length,
      observationRegions: observationReport.results.length,
      regionsWithRecentObservationRecords: regionIdsWithRecentObs.length,
      regionsWithAtLeastOneForecastObservationPair: regionIdsWithPairs.size,
      pairedRows: uniquePairs.length
    },
    regionalSummaries,
    pairs: uniquePairs,
    interpretation: "Pilot diagnostics only. Sparse or non-representative station records cannot establish provider accuracy or justify source weighting. The archived forecasts currently cover Open-Meteo only; VC, Foreca, WeatherAPI and OpenWeather require their own issue-time archives before comparable verification."
  };
}

async function main() {
  const observationReport = JSON.parse(await fs.readFile(observationPath, "utf8"));
  const names = (await fs.readdir(snapshotDir)).filter(name => /^\\d{4}-\\d{2}-\\d{2}\\.json$/.test(name)).sort();
  const snapshots = [];
  for (const name of names) {
    try { snapshots.push(JSON.parse(await fs.readFile(path.join(snapshotDir, name), "utf8"))); }
    catch (error) { console.warn("Skipping unreadable snapshot", name, error.message); }
  }
  const report = buildForecastObservationVerification(snapshots, observationReport);
  await fs.mkdir(outputDir, { recursive: true });
  const date = new Date().toISOString().slice(0, 10);
  const serialized = JSON.stringify(report, null, 2) + "\\n";
  await fs.writeFile(path.join(outputDir, "verification-latest.json"), serialized);
  await fs.writeFile(path.join(outputDir, "verification-" + date + ".json"), serialized);
  console.log(JSON.stringify({ coverage: report.coverage, regionalSummaries: report.regionalSummaries }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
