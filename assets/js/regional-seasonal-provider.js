import { FORECAST_COUNTRIES } from "./forecast-engine.js";
import { fetchCourseSeasonalForecast } from "./long-range-api.js";
import { normalizeOpenMeteoSeasonalPayload } from "./forecast-evidence-adapter.js";
import { fetchBothModelMetadata } from "./open-meteo-model-metadata.js";
import { assessSourceFreshness } from "./source-freshness-guard.js";
import { summarizeRegionalSeasonalProvenance } from "./regional-provenance-binding.js";

const DEFAULT_CONCURRENCY = 4;
const finite = value => typeof value === "number" && Number.isFinite(value);
const MODEL_FRESHNESS_POLICY = Object.freeze({
  ec46: { model: "ecmwf_ec46", graceSeconds: 43200 },
  seas5: { model: "ecmwf_seas5", graceSeconds: 604800 }
});

function validateRegionalBatchInput(regions, concurrency) {
  if (!Array.isArray(regions) || !regions.length) {
    throw new TypeError("regions must be a non-empty array");
  }
  if (regions.length > 80) throw new RangeError("batch cannot exceed the registered 80 regions");
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) {
    throw new RangeError("concurrency must be an integer from 1 to 8");
  }
  const normalized = regions.map(normalizeRegion);
  const ids = normalized.map(region => region.id);
  if (new Set(ids).size !== ids.length) throw new TypeError("duplicate region IDs are not allowed");
  return normalized;
}

function assessMetadataPreflight(metadata, auditNow) {
  const lanes = Object.entries(MODEL_FRESHNESS_POLICY).map(([lane, policy]) => {
    const snapshot = metadata?.[lane] ?? null;
    const freshness = snapshot?.status === "available"
      ? assessSourceFreshness({
          requestedModel: policy.model,
          expectedModel: policy.model,
          modelInitialisedAt: snapshot.lastRunInitialisationTime,
          modelModifiedAt: snapshot.lastRunModificationTime,
          fetchedAt: snapshot.fetchedAt,
          updateIntervalSeconds: snapshot.updateIntervalSeconds,
          graceSeconds: policy.graceSeconds,
          now: auditNow
        })
      : {
          status: "review-required",
          publishEligible: false,
          flags: ["global-model-metadata-unavailable"]
        };
    return { lane, model: policy.model, status: freshness.status, freshness };
  });
  return {
    status: lanes.every(row => row.status === "fresh") ? "ready" : "blocked",
    lanes,
    regionalRequestsAllowed: lanes.every(row => row.status === "fresh")
  };
}

function normalizeRegion(region) {
  if (!region || typeof region !== "object" || typeof region.id !== "string" || !region.id.trim()) {
    throw new TypeError("region.id is required");
  }
  if (!FORECAST_COUNTRIES.includes(region.countryCode)) {
    throw new TypeError("unsupported region countryCode: " + region.countryCode);
  }
  if (!region.id.startsWith(region.countryCode + "-")) {
    throw new TypeError("region ID does not match countryCode: " + region.id);
  }
  const point = region.candidateCoordinates;
  if (!region.regionalClimateEligible || !point || !finite(point.latitude) ||
      !finite(point.longitude) || typeof point.timezone !== "string" || !point.timezone.trim()) {
    throw new TypeError("approved regional climate representative point is required: " + region.id);
  }
  return {
    id: region.id,
    countryCode: region.countryCode,
    timezone: point.timezone,
    latitude: point.latitude,
    longitude: point.longitude
  };
}

export async function fetchRegionalSeasonalEvidence(region, fetchImpl = fetch, metadataSnapshot = null) {
  const normalizedRegion = normalizeRegion(region);
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");

  const course = {
    id: normalizedRegion.id,
    regionalClimate: {
      subregionId: normalizedRegion.id,
      representativePoint: {
        latitude: normalizedRegion.latitude,
        longitude: normalizedRegion.longitude
      },
      timezone: normalizedRegion.timezone
    }
  };
  const fetched = await fetchCourseSeasonalForecast(course, fetchImpl, { metadataSnapshot });
  const weeklyNormalized = normalizeOpenMeteoSeasonalPayload({
    model: fetched.modelId?.weekly ?? "ecmwf_ec46",
    weekly: fetched.weekly,
    weekly_units: fetched.weeklyUnits
  });
  const monthlyNormalized = normalizeOpenMeteoSeasonalPayload({
    model: fetched.modelId?.monthly ?? "ecmwf_seas5",
    monthly: fetched.monthly,
    monthly_units: fetched.monthlyUnits
  });
  const normalized = {
    weeklySignals: weeklyNormalized.weeklySignals,
    monthlySignals: monthlyNormalized.monthlySignals,
    quality: {
      weeklyRejectedMissingValidTo: weeklyNormalized.quality.weeklyRejectedMissingValidTo,
      monthlyRejectedInvalidMonth: monthlyNormalized.quality.monthlyRejectedInvalidMonth
    }
  };

  const hasUsableSignal = row =>
    finite(row.temperatureAnomalyC) ||
    finite(row.wetDayFrequencyAnomalyPp) ||
    (finite(row.precipitationAnomaly) &&
      ["mm", "millimeter", "millimeters", "millimetre", "millimetres"].includes(
        String(row.precipitationAnomalyUnit ?? "").trim().toLowerCase()
      )) ||
    finite(row.precipitationEfi);
  const weeklyAvailable = normalized.weeklySignals.some(hasUsableSignal);
  const monthlyAvailable = normalized.monthlySignals.some(hasUsableSignal);
  const status = weeklyAvailable && monthlyAvailable ? "complete" :
    weeklyAvailable || monthlyAvailable ? "partial" : "unavailable";

  return {
    schemaVersion: 1,
    recordType: "regional-seasonal-evidence",
    region: normalizedRegion,
    provider: fetched.provider,
    model: fetched.model,
    modelId: fetched.modelId,
    fetchedAt: fetched.fetchedAt,
    sourceEvidence: fetched.sourceEvidence,
    status,
    laneStatus: {
      weekly: {
        model: "ecmwf_ec46",
        requestStatus: fetched.sourceEvidence?.weekly?.requestStatus ?? "unknown",
        dataStatus: normalized.weeklySignals.length ? "available" : "no-usable-signals",
        signalCount: normalized.weeklySignals.length
      },
      monthly: {
        model: "ecmwf_seas5",
        requestStatus: fetched.sourceEvidence?.monthly?.requestStatus ?? "unknown",
        dataStatus: normalized.monthlySignals.length ? "available" : "no-usable-signals",
        signalCount: normalized.monthlySignals.length
      }
    },
    weeklySignals: normalized.weeklySignals,
    monthlySignals: normalized.monthlySignals,
    quality: {
      ...normalized.quality,
      reason: [fetched.sourceEvidence?.weekly?.error, fetched.sourceEvidence?.monthly?.error].filter(Boolean).join("; ") || null,
      providerWeeklyPeriods: fetched.seasonalQuality?.weekly?.periods ?? 0,
      providerMonthlyPeriods: fetched.seasonalQuality?.monthly?.periods ?? 0,
      weeklyModel: fetched.modelId?.weekly ?? null,
      monthlyModel: fetched.modelId?.monthly ?? null,
      weeklyIssuedAt: fetched.sourceEvidence?.weekly?.issuedAt ?? null,
      monthlyIssuedAt: fetched.sourceEvidence?.monthly?.issuedAt ?? null,
      weeklyRequestStatus: fetched.sourceEvidence?.weekly?.requestStatus ?? "unknown",
      monthlyRequestStatus: fetched.sourceEvidence?.monthly?.requestStatus ?? "unknown",
      weeklyRequestError: fetched.sourceEvidence?.weekly?.error ?? null,
      monthlyRequestError: fetched.sourceEvidence?.monthly?.error ?? null,
      weeklyUsable: normalized.weeklySignals.length,
      monthlyUsable: normalized.monthlySignals.length
    },
    activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
  };
}

export async function fetchRegionalSeasonalBatch(regions, {
  fetchImpl = fetch,
  concurrency = DEFAULT_CONCURRENCY,
  metadataSnapshot = null
} = {}) {
  const normalized = validateRegionalBatchInput(regions, concurrency);

  const results = new Array(regions.length);
  let cursor = 0;
  const worker = async () => {
    while (true) {
      const index = cursor++;
      if (index >= regions.length) return;
      try {
        results[index] = await fetchRegionalSeasonalEvidence(regions[index], fetchImpl, metadataSnapshot);
      } catch (error) {
        results[index] = {
          schemaVersion: 1,
          recordType: "regional-seasonal-evidence",
          region: normalized[index],
          provider: "Open-Meteo Seasonal Forecast API",
          model: null,
          modelId: null,
          fetchedAt: null,
          sourceEvidence: {
            weekly: {
              requestedModel: "ecmwf_ec46",
              requestStatus: "failed",
              requestStartedAt: null,
              fetchedAt: null,
              issuedAt: null,
              responseModel: null,
              error: error instanceof Error ? error.message : String(error),
              globalModelMetadata: metadataSnapshot?.ec46 ?? null
            },
            monthly: {
              requestedModel: "ecmwf_seas5",
              requestStatus: "failed",
              requestStartedAt: null,
              fetchedAt: null,
              issuedAt: null,
              responseModel: null,
              error: error instanceof Error ? error.message : String(error),
              globalModelMetadata: metadataSnapshot?.seas5 ?? null
            }
          },
          status: "unavailable",
          laneStatus: {
            weekly: { model: "ecmwf_ec46", requestStatus: "failed", dataStatus: "unavailable", signalCount: 0 },
            monthly: { model: "ecmwf_seas5", requestStatus: "failed", dataStatus: "unavailable", signalCount: 0 }
          },
          weeklySignals: [],
          monthlySignals: [],
          quality: { reason: error instanceof Error ? error.message : String(error) },
          activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
        };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, regions.length) }, worker));

  const counts = results.reduce((acc, row) => {
    acc[row.status] = (acc[row.status] ?? 0) + 1;
    return acc;
  }, {});
  const laneSummary = ["weekly", "monthly"].reduce((summary, lane) => {
    const rows = results.map(row => row.laneStatus?.[lane] ?? {});
    summary[lane] = {
      model: lane === "weekly" ? "ecmwf_ec46" : "ecmwf_seas5",
      requestSucceeded: rows.filter(row => row.requestStatus === "success").length,
      requestFailed: rows.filter(row => row.requestStatus === "failed").length,
      dataAvailable: rows.filter(row => row.dataStatus === "available").length,
      noUsableSignals: rows.filter(row => row.dataStatus === "no-usable-signals").length,
      signalCount: rows.reduce((sum, row) => sum + (Number.isInteger(row.signalCount) ? row.signalCount : 0), 0)
    };
    return summary;
  }, {});
  return {
    schemaVersion: 1,
    batchId: "ASIA_EIGHT_COUNTRY_SEASONAL_EVIDENCE",
    requestedRegions: regions.length,
    counts,
    laneSummary,
    status: results.every(row => row.status === "complete") ? "complete" :
      results.some(row => row.status === "complete" || row.status === "partial") ? "partial" : "unavailable",
    results,
    activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
  };
}


/**
 * Build one coherent eight-country seasonal evidence bundle.
 * The two global model metadata endpoints are fetched first. Regional requests
 * are not started unless both latest metadata snapshots are available.
 * The returned bundle is audit/data-preparation only and is not connected to
 * production estimates, ranking, or UI.
 */
export async function fetchRegionalSeasonalBundle(regions, {
  fetchImpl = fetch,
  concurrency = DEFAULT_CONCURRENCY,
  metadataOptions = {},
  auditNow = new Date().toISOString()
} = {}) {
  // Reject malformed input before spending calls on global metadata endpoints.
  validateRegionalBatchInput(regions, concurrency);
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");

  const metadata = await fetchBothModelMetadata({
    ...metadataOptions,
    fetchImpl
  });
  const preflight = assessMetadataPreflight(metadata, auditNow);
  if (metadata.status !== "available" || !preflight.regionalRequestsAllowed) {
    return {
      schemaVersion: 1,
      bundleId: "ASIA_EIGHT_COUNTRY_EC46_SEAS5_BUNDLE",
      status: "metadata-preflight-blocked",
      createdAt: auditNow,
      metadata,
      preflight,
      requestedRegions: regions.length,
      regionalRequestsStarted: false,
      counts: { complete: 0, partial: 0, unavailable: 0 },
      laneSummary: {
        weekly: {
          model: "ecmwf_ec46", requestSucceeded: 0, requestFailed: 0,
          dataAvailable: 0, noUsableSignals: 0, signalCount: 0
        },
        monthly: {
          model: "ecmwf_seas5", requestSucceeded: 0, requestFailed: 0,
          dataAvailable: 0, noUsableSignals: 0, signalCount: 0
        }
      },
      results: [],
      provenanceSummary: null,
      activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
    };
  }

  const metadataSnapshot = { ec46: metadata.ec46, seas5: metadata.seas5 };
  const batch = await fetchRegionalSeasonalBatch(regions, {
    fetchImpl,
    concurrency,
    metadataSnapshot
  });
  const results = batch.results.map(row => ({
    ...row,
    sourceEvidence: {
      ...row.sourceEvidence,
      metadataSnapshotFetchedBeforeRegionalRequests: true
    }
  }));
  const provenanceSummary = summarizeRegionalSeasonalProvenance(results, { auditNow });

  return {
    schemaVersion: 1,
    bundleId: "ASIA_EIGHT_COUNTRY_EC46_SEAS5_BUNDLE",
    status: batch.status,
    createdAt: auditNow,
    metadata,
    preflight,
    requestedRegions: batch.requestedRegions,
    regionalRequestsStarted: true,
    counts: batch.counts,
    laneSummary: batch.laneSummary,
    results,
    provenanceSummary,
    activation: { productionEnabled: false, rankingEnabled: false, uiConnected: false }
  };
}
