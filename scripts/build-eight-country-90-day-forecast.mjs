import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchRegionalSeasonalBundle } from "../assets/js/regional-seasonal-provider.js";
import { buildNineToFifteenDailyRows } from "../assets/js/short-range-window-adapter.js";
import { buildEightCountry90DayForecast } from "../assets/js/eight-country-90-day-engine.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = resolve(ROOT, "public/data/long-range/asia-eight-country-90-day-v1.json");
const CACHE_DIR = resolve(ROOT, "data/multi-source-course-forecasts");
const CACHE_MAX_AGE_HOURS = 36;
const CONCURRENCY = 4;

const readJson = async path => JSON.parse(await readFile(path, "utf8"));
const localDateAt = (timezone, instant = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
};
const finite = value => typeof value === "number" && Number.isFinite(value);

async function readShortRangeCache(region, referenceDate) {
  const path = resolve(CACHE_DIR, encodeURIComponent(region.representativeCourseId) + ".json");
  try {
    const snapshot = await readJson(path);
    const ageHours = (Date.now() - Date.parse(snapshot.generatedAt)) / 3600000;
    if (!Number.isFinite(ageHours) || ageHours < -1 || ageHours > CACHE_MAX_AGE_HOURS) {
      return { rows: {}, status: "stale-or-invalid", ageHours: Number.isFinite(ageHours) ? ageHours : null };
    }
    const result = buildNineToFifteenDailyRows(snapshot, referenceDate, 16);
    return {
      rows: result.rows,
      status: "available",
      generatedAt: snapshot.generatedAt,
      ageHours: Math.round(ageHours * 10) / 10,
      sourceCoverage: result.coverage
    };
  } catch (error) {
    return { rows: {}, status: "missing-or-invalid", error: String(error) };
  }
}

async function main() {
  const [registry, climateNormalsDataset] = await Promise.all([
    readJson(resolve(ROOT, "config/global/weather-subregions.json")),
    readJson(resolve(ROOT, "public/data/long-range/era5-1991-2020-normals.json"))
  ]);
  const configuredRegions = registry.countries.flatMap(country =>
    country.subregions.map(region => ({ ...region, countryCode: country.countryCode }))
  );
  const regions = configuredRegions.filter(region => region.forecastExcluded !== true);
  if (configuredRegions.length !== 80 || regions.length !== 79) {
    throw new Error("Expected 80 configured subregions and 79 active forecast regions; found " + configuredRegions.length + " / " + regions.length);
  }

  const now = new Date();
  const referenceDate = localDateAt("Asia/Taipei", now);
  const referenceDateByRegion = Object.fromEntries(regions.map(region =>
    [region.id, localDateAt(region.candidateCoordinates.timezone, now)]
  ));

  console.log("Fetching fresh global EC46 / SEAS5 model metadata and 79 active regional signals...");
  let seasonalBundle = await fetchRegionalSeasonalBundle(regions, {
    concurrency: CONCURRENCY,
    auditNow: now.toISOString()
  });

  const recoverLastKnownGood = previous => {
    if (!previous?.generatedAt || !previous?.forecast?.regionPlans) return null;
    const ageHours = (Date.now() - Date.parse(previous.generatedAt)) / 3600000;
    if (!Number.isFinite(ageHours) || ageHours < 0 || ageHours > 48) return null;
    const summarizeLastKnownGoodLanes = results => Object.fromEntries(["weekly", "monthly"].map(lane => {
      const rows = results.map(row => row.laneStatus?.[lane] ?? {});
      return [lane, {
        model: lane === "weekly" ? "ecmwf_ec46" : "ecmwf_seas5",
        requestSucceeded: 0,
        requestFailed: 0,
        lastKnownGoodReused: rows.filter(row => row.requestStatus === "last-known-good").length,
        dataAvailable: rows.filter(row => row.dataStatus === "available").length,
        noUsableSignals: rows.filter(row => row.dataStatus === "unavailable").length,
        signalCount: rows.reduce((sum, row) => sum + (Number.isInteger(row.signalCount) ? row.signalCount : 0), 0)
      }];
    }));
    const storedSeasonalRegions = previous.seasonalEvidence?.regions;
    if (Array.isArray(storedSeasonalRegions) && storedSeasonalRegions.length >= 79) {
      const storedById = new Map(storedSeasonalRegions.map(row => [row.regionId, row]));
      const regionResults = regions.map(region => {
        const stored = storedById.get(region.id);
        if (!stored) return null;
        return {
          schemaVersion: 1,
          recordType: "regional-seasonal-evidence",
          region: {
            id: region.id,
            countryCode: region.countryCode,
            timezone: region.candidateCoordinates.timezone,
            latitude: region.candidateCoordinates.latitude,
            longitude: region.candidateCoordinates.longitude
          },
          provider: "Open-Meteo Seasonal Forecast API",
          model: "ECMWF EC46 + ECMWF SEAS5 (last-known-good)",
          modelId: stored.modelId ?? { weekly: "ecmwf_ec46", monthly: "ecmwf_seas5" },
          fetchedAt: stored.fetchedAt ?? previous.seasonalEvidence.createdAt ?? previous.generatedAt,
          sourceEvidence: stored.sourceEvidence ?? null,
          status: stored.status,
          laneStatus: {
            weekly: { model: "ecmwf_ec46", requestStatus: "last-known-good", dataStatus: stored.weeklySignals?.length ? "available" : "unavailable", signalCount: stored.weeklySignals?.length ?? 0 },
            monthly: { model: "ecmwf_seas5", requestStatus: "last-known-good", dataStatus: stored.monthlySignals?.length ? "available" : "unavailable", signalCount: stored.monthlySignals?.length ?? 0 }
          },
          weeklySignals: stored.weeklySignals ?? [],
          monthlySignals: stored.monthlySignals ?? [],
          quality: { reusedLastKnownGood: true, ageHours }
        };
      });
      if (regionResults.every(row => row?.status === "complete")) {
        return {
          schemaVersion: 1,
          bundleId: "ASIA_EIGHT_COUNTRY_EC46_SEAS5_BUNDLE",
          status: "last-known-good-reused",
          createdAt: previous.seasonalEvidence.createdAt ?? previous.seasonalBundle?.createdAt ?? previous.generatedAt,
          lastKnownGoodAgeHours: Math.round(ageHours * 10) / 10,
          metadata: previous.seasonalBundle?.metadata ?? null,
          preflight: seasonalBundle.preflight ?? null,
          requestedRegions: 79,
          regionalRequestsStarted: false,
          counts: { complete: 79, partial: 0, unavailable: 0 },
          laneSummary: summarizeLastKnownGoodLanes(regionResults),
          provenanceSummary: null,
          results: regionResults
        };
      }
    }
    const plans = new Map(previous.forecast.regionPlans.map(row => [row.regionId, row]));
    const regionResults = regions.map(region => {
      const plan = plans.get(region.id)?.plan;
      const records = plan?.records ?? [];
      const weekly = new Map();
      const monthly = new Map();
      let weeklyProvenance = null;
      let monthlyProvenance = null;
      for (const record of records) {
        const weeklySignal = record.evidence?.weeklySignal;
        if (weeklySignal?.validFrom && weeklySignal?.validTo) {
          weekly.set(weeklySignal.validFrom + "|" + weeklySignal.validTo, weeklySignal);
          weeklyProvenance ??= record.provenance?.weeklySignal ?? null;
        }
        const monthlySignal = record.evidence?.monthlySignal;
        if (monthlySignal?.month) {
          monthly.set(monthlySignal.month, monthlySignal);
          monthlyProvenance ??= record.provenance?.monthlySignal ?? null;
        }
      }
      const weeklySignals = [...weekly.values()];
      const monthlySignals = [...monthly.values()];
      const status = weeklySignals.length && monthlySignals.length ? "complete" :
        weeklySignals.length || monthlySignals.length ? "partial" : "unavailable";
      return {
        schemaVersion: 1,
        recordType: "regional-seasonal-evidence",
        region: {
          id: region.id,
          countryCode: region.countryCode,
          timezone: region.candidateCoordinates.timezone,
          latitude: region.candidateCoordinates.latitude,
          longitude: region.candidateCoordinates.longitude
        },
        provider: "Open-Meteo Seasonal Forecast API",
        model: "ECMWF EC46 + ECMWF SEAS5 (last-known-good)",
        modelId: { weekly: "ecmwf_ec46", monthly: "ecmwf_seas5" },
        fetchedAt: previous.generatedAt,
        sourceEvidence: { weekly: weeklyProvenance, monthly: monthlyProvenance },
        status,
        laneStatus: {
          weekly: { model: "ecmwf_ec46", requestStatus: "last-known-good", dataStatus: weeklySignals.length ? "available" : "unavailable", signalCount: weeklySignals.length },
          monthly: { model: "ecmwf_seas5", requestStatus: "last-known-good", dataStatus: monthlySignals.length ? "available" : "unavailable", signalCount: monthlySignals.length }
        },
        weeklySignals,
        monthlySignals,
        quality: { reusedLastKnownGood: true, ageHours }
      };
    });
    if (regionResults.length !== 79 || regionResults.some(row => row.status !== "complete")) return null;
    return {
      schemaVersion: 1,
      bundleId: "ASIA_EIGHT_COUNTRY_EC46_SEAS5_BUNDLE",
      status: "last-known-good-reused",
      createdAt: previous.seasonalBundle?.createdAt ?? previous.generatedAt,
      lastKnownGoodAgeHours: Math.round(ageHours * 10) / 10,
      metadata: previous.seasonalBundle?.metadata ?? null,
      preflight: seasonalBundle.preflight ?? null,
      requestedRegions: 79,
      regionalRequestsStarted: false,
      counts: { complete: 79, partial: 0, unavailable: 0 },
      laneSummary: summarizeLastKnownGoodLanes(regionResults),
      provenanceSummary: null,
      results: regionResults
    };
  };

  if (!seasonalBundle.regionalRequestsStarted || seasonalBundle.status === "metadata-preflight-blocked") {
    let previous = null;
    try {
      previous = await readJson(OUTPUT);
    } catch {}
    const restored = recoverLastKnownGood(previous);
    if (!restored) {
      throw new Error("Seasonal model metadata preflight blocked and no complete last-known-good 79-active-region bundle is available: " +
        JSON.stringify(seasonalBundle.preflight));
    }
    console.warn("Live metadata preflight blocked; reusing complete last-known-good EC46/SEAS5 evidence from " +
      restored.createdAt + " (" + restored.lastKnownGoodAgeHours + " hours old).");
    seasonalBundle = restored;
  }
  if (seasonalBundle.requestedRegions !== 79 || seasonalBundle.results.length !== 79) {
    throw new Error("Seasonal evidence bundle is not complete for all 79 active forecast regions");
  }

  const shortRangeDailyByRegion = {};
  const shortRangeCoverage = {};
  for (const region of regions) {
    const referenceDateLocal = referenceDateByRegion[region.id];
    const cache = await readShortRangeCache(region, referenceDateLocal);
    shortRangeDailyByRegion[region.id] = cache.rows;
    shortRangeCoverage[region.id] = {
      status: cache.status,
      generatedAt: cache.generatedAt ?? null,
      ageHours: cache.ageHours ?? null,
      sourceCoverage: cache.sourceCoverage ?? null,
      error: cache.error ?? null
    };
  }

  const forecast = buildEightCountry90DayForecast({
    regionRegistry: registry,
    referenceDate,
    referenceDateByRegion,
    climateNormalsDataset,
    shortRangeDailyByRegion,
    seasonalEvidenceByRegion: seasonalBundle.results
  });

  const seasonalByRegion = Object.fromEntries(seasonalBundle.results.map(row => [
    row.region.id,
    {
      status: row.status,
      weekly: row.laneStatus?.weekly ?? null,
      monthly: row.laneStatus?.monthly ?? null,
      weeklySignals: row.weeklySignals?.length ?? 0,
      monthlySignals: row.monthlySignals?.length ?? 0
    }
  ]));
  const countrySummary = registry.countries.map(country => {
    const rows = forecast.regionPlans.filter(row => row.countryCode === country.countryCode);
    const counts = rows.reduce((total, row) => {
      for (const [status, count] of Object.entries(row.counts)) total[status] = (total[status] ?? 0) + count;
      return total;
    }, {});
    return {
      countryCode: country.countryCode,
      countryNameZh: country.countryNameZh,
      regions: rows.length,
      counts,
      shortRangeFreshCacheRegions: rows.filter(row => shortRangeCoverage[row.regionId].status === "available").length,
      seasonalCompleteRegions: rows.filter(row => row.seasonalEvidenceStatus === "complete").length,
      seasonalPartialRegions: rows.filter(row => row.seasonalEvidenceStatus === "partial").length,
      seasonalUnavailableRegions: rows.filter(row => row.seasonalEvidenceStatus === "unavailable").length
    };
  });

  const leadDayCoverage = Array.from({ length: 90 }, (_, index) => {
    const leadDay = index + 1;
    const rows = forecast.regionPlans.flatMap(region => region.plan.records.filter(row => row.leadDay === leadDay));
    return {
      leadDay,
      dateRangeLocal: rows.length ? { earliest: rows.map(row => row.dateLocal).sort()[0], latest: rows.map(row => row.dateLocal).sort().at(-1) } : null,
      available: rows.filter(row => row.status === "available").length,
      partial: rows.filter(row => row.status === "partial").length,
      unavailable: rows.filter(row => row.status === "unavailable").length,
      boundaryGap: rows.filter(row => row.status === "boundary-gap").length
    };
  });
  const compactForecast = {
    schemaVersion: forecast.schemaVersion,
    engineId: forecast.engineId,
    status: forecast.status,
    referenceDate: forecast.referenceDate,
    regionCount: forecast.regionCount,
    expectedDailyRecords: forecast.expectedDailyRecords,
    counts: forecast.counts,
    policy: forecast.policy,
    regionPlans: forecast.regionPlans.map(region => ({
      regionId: region.regionId,
      countryCode: region.countryCode,
      localReferenceDate: region.localReferenceDate,
      status: region.status,
      counts: region.counts,
      climateNormalError: region.climateNormalError,
      seasonalEvidenceStatus: region.seasonalEvidenceStatus,
      records: region.plan.records.map(row => ({
        schemaVersion: row.schemaVersion,
        geography: row.geography,
        dateLocal: row.dateLocal,
        leadDay: row.leadDay,
        horizonBand: row.horizonBand,
        recordNature: row.recordNature,
        maturityDescription: row.maturityDescription,
        status: row.status,
        dailyEstimateOrigin: row.dailyEstimateOrigin ?? null,
        weather: row.weather,
        confidenceByVariable: row.confidenceByVariable,
        uncertainty: row.uncertainty ?? null,
        missingInputs: row.missingInputs,
        policy: row.policy ?? null
      }))
    }))
  };

  const output = {
    schemaVersion: 1,
    recordType: "asia-eight-country-90-day-daily-forecast",
    generatedAt: new Date().toISOString(),
    referenceDate,
    timezonePolicy: "each region uses its own registered local timezone and local D1",
    sourcePolicy: {
      shortRange: "Existing Visual Crossing + Foreca cached hourly data summarized over 09:00-15:00 local time; cache must be <=36 hours old",
      extendedRange: "Fresh Open-Meteo ECMWF EC46 weekly signals + stored ERA5 1991-2020 daily climate baseline",
      seasonalRange: "Fresh Open-Meteo ECMWF SEAS5 monthly signals + stored ERA5 1991-2020 daily climate baseline",
      transitionBridge: "D42-D45 weighted EC46-to-SEAS5 transition estimate; not a deterministic daily weather forecast",
      historicalSource: climateNormalsDataset.provider + " / " + climateNormalsDataset.model,
      historicalReferencePeriod: climateNormalsDataset.referencePeriod,
      historicalDataIsSupplementOnly: true,
      era5LandUsed: false,
      seas5HindcastUsed: false,
      stationDataUsed: false,
      numericDailyRainProbabilityForLongRange: false
    },
    seasonalBundle: {
      status: seasonalBundle.status,
      createdAt: seasonalBundle.createdAt,
      lastKnownGoodAgeHours: seasonalBundle.lastKnownGoodAgeHours ?? null,
      metadata: Object.fromEntries(["ec46", "seas5"].map(key => {
        const row = seasonalBundle.metadata?.[key] ?? {};
        return [key, { model: row.model, status: row.status, fetchedAt: row.fetchedAt, lastRunInitialisationTime: row.lastRunInitialisationTime, lastRunModificationTime: row.lastRunModificationTime, lastRunAvailabilityTime: row.lastRunAvailabilityTime, updateIntervalSeconds: row.updateIntervalSeconds }];
      })),
      preflight: seasonalBundle.preflight,
      counts: seasonalBundle.counts,
      laneSummary: seasonalBundle.laneSummary,
      provenanceSummary: null,
      regions: seasonalByRegion
    },
    seasonalEvidence: {
      createdAt: seasonalBundle.createdAt,
      regions: seasonalBundle.results.map(row => ({
        regionId: row.region.id,
        countryCode: row.region.countryCode,
        status: row.status,
        weeklySignals: row.weeklySignals,
        monthlySignals: row.monthlySignals,
        sourceEvidence: Object.fromEntries(["weekly", "monthly"].map(lane => {
          const evidence = row.sourceEvidence?.[lane] ?? {};
          const metadata = evidence.globalModelMetadata ?? {};
          return [lane, {
            provider: evidence.provider ?? null,
            requestedModel: evidence.requestedModel ?? null,
            responseModel: evidence.responseModel ?? null,
            fetchedAt: evidence.fetchedAt ?? null,
            requestStatus: evidence.requestStatus ?? null,
            httpStatus: evidence.httpStatus ?? null,
            issuedAt: evidence.issuedAt ?? null,
            globalModelMetadata: {
              model: metadata.model ?? null,
              status: metadata.status ?? null,
              fetchedAt: metadata.fetchedAt ?? null,
              lastRunInitialisationTime: metadata.lastRunInitialisationTime ?? null,
              lastRunModificationTime: metadata.lastRunModificationTime ?? null,
              lastRunAvailabilityTime: metadata.lastRunAvailabilityTime ?? null
            }
          }];
        })),
        modelId: row.modelId,
        fetchedAt: row.fetchedAt
      }))
    },
    shortRangeCoverage,
    leadDayCoverage,
    countrySummary,
    forecast: compactForecast
  };

  await mkdir(dirname(OUTPUT), { recursive: true });
  await writeFile(OUTPUT, JSON.stringify(output) + "\n");
  const summary = {
    status: forecast.regionPlans.length === 79 && forecast.expectedDailyRecords === 7110 ? "generated" : "invalid",
    output: "public/data/long-range/asia-eight-country-90-day-v1.json",
    generatedAt: output.generatedAt,
    regionCount: forecast.regionCount,
    expectedDailyRecords: forecast.expectedDailyRecords,
    recordCounts: forecast.counts,
    leadDayCoverage,
    seasonalBundleStatus: seasonalBundle.status,
    seasonalLaneSummary: seasonalBundle.laneSummary,
    freshShortRangeRegions: Object.values(shortRangeCoverage).filter(row => row.status === "available").length,
    countries: countrySummary
  };
  console.log(JSON.stringify(summary, null, 2));
  if (summary.status !== "generated") throw new Error("Forecast output contract failed");
}

main().catch(error => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
