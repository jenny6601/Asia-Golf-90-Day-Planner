const finite = value => typeof value === "number" && Number.isFinite(value);
const EARTH_RADIUS_KM = 6371;
const LIMITS = Object.freeze({
  temperatureAnomalyAbsC: 5,
  precipitationAnomalyAbsMm: 200,
  temperatureNeighborFloorC: 1.5,
  precipitationNeighborFloorMm: 50,
  robustMadMultiplier: 3,
  maxNeighborDistanceKm: 500,
  neighborCount: 3
});
function median(values) {
  const sorted = values.filter(finite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
function haversineKm(a, b) {
  const rad = degrees => degrees * Math.PI / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const lat1 = rad(a.latitude), lat2 = rad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, h)));
}
function robustSpatialCheck(target, peers, field, floor) {
  const candidates = peers
    .filter(peer => peer.id !== target.id && peer.countryCode === target.countryCode)
    .map(peer => ({
      id: peer.id,
      distanceKm: haversineKm(target.coordinates, peer.coordinates),
      value: peer.values[field]
    }))
    .filter(peer => peer.distanceKm <= LIMITS.maxNeighborDistanceKm && finite(peer.value))
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, LIMITS.neighborCount);
  if (candidates.length < 2 || !finite(target.values[field])) {
    return { status: "insufficient-neighbors", neighborCount: candidates.length, neighbors: candidates };
  }
  const center = median(candidates.map(peer => peer.value));
  const mad = median(candidates.map(peer => Math.abs(peer.value - center)));
  const threshold = Math.max(floor, LIMITS.robustMadMultiplier * 1.4826 * (mad ?? 0));
  const delta = target.values[field] - center;
  return {
    status: Math.abs(delta) > threshold ? "spatial-outlier-review" : "within-local-range",
    value: target.values[field],
    neighborMedian: center,
    deltaFromNeighborMedian: delta,
    robustMad: mad,
    reviewThreshold: threshold,
    neighborCount: candidates.length,
    neighbors: candidates
  };
}

/**
 * Non-destructive plausibility checks for one calendar month across the
 * registered regional climate points. Flags are review prompts, never edits.
 */
export function auditMonthlySpatialPlausibility(regions, month) {
  if (!Array.isArray(regions) || !regions.length) throw new TypeError("regions must be non-empty");
  if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new TypeError("month must be YYYY-MM");
  }
  const points = regions.map(region => {
    const row = region.months?.find(item => item.month === month);
    const coordinates = region.coordinates;
    if (!coordinates || !finite(coordinates.latitude) || !finite(coordinates.longitude)) {
      throw new TypeError("valid regional climate coordinates required: " + region.id);
    }
    const temp = row?.temperature;
    const precip = row?.precipitation;
    return {
      id: region.id,
      countryCode: region.countryCode,
      coordinates,
      values: {
        temperature: temp?.unit === "°C" && finite(temp.value) ? temp.value : null,
        precipitation: precip?.unit === "mm" && finite(precip.value) ? precip.value : null
      },
      sourceStatus: row?.status ?? "missing-month",
      sourceVersion: row?.provenance?.sourceVersion ?? null,
      source: row?.provenance?.source ?? null
    };
  });
  return points.map(point => {
    const absoluteFlags = [];
    if (point.values.temperature !== null &&
        Math.abs(point.values.temperature) > LIMITS.temperatureAnomalyAbsC) {
      absoluteFlags.push("temperature-anomaly-absolute-range");
    }
    if (point.values.precipitation !== null &&
        Math.abs(point.values.precipitation) > LIMITS.precipitationAnomalyAbsMm) {
      absoluteFlags.push("precipitation-anomaly-absolute-range");
    }
    const temperatureSpatial = robustSpatialCheck(
      point, points, "temperature", LIMITS.temperatureNeighborFloorC
    );
    const precipitationSpatial = robustSpatialCheck(
      point, points, "precipitation", LIMITS.precipitationNeighborFloorMm
    );
    const flags = [
      ...absoluteFlags,
      ...(temperatureSpatial.status === "spatial-outlier-review" ? ["temperature-neighbor-outlier"] : []),
      ...(precipitationSpatial.status === "spatial-outlier-review" ? ["precipitation-neighbor-outlier"] : []),
      ...(point.values.temperature === null ? ["temperature-missing-or-unit-invalid"] : []),
      ...(point.values.precipitation === null ? ["precipitation-missing-or-unit-invalid"] : [])
    ];
    return {
      id: point.id,
      countryCode: point.countryCode,
      month,
      sourceStatus: point.sourceStatus,
      source: point.source,
      sourceVersion: point.sourceVersion,
      values: point.values,
      absoluteRangeFlags: absoluteFlags,
      spatial: { temperature: temperatureSpatial, precipitation: precipitationSpatial },
      flags,
      disposition: flags.length ? "review-required" : "no-anomaly-flag",
      note: "異常標記只要求人工複核，不代表資料錯誤；不自動刪除、修正或插補。"
    };
  });
}

export function monthlyQualityLimits() {
  return { ...LIMITS };
}
