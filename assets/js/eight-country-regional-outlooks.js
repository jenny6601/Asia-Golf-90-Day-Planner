import { buildRegionalLongRangeOutlook } from "./regional-long-range-outlook.js";

const EXPECTED_COUNTRIES = new Set(["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"]);
const EXPECTED_COUNTRY_COUNTS = Object.freeze({
  JP: 37, KR: 6, CN: 7, VN: 6, TH: 7, MY: 8, SG: 1, ID: 8
});

/**
 * Build D17-D90 outlooks for the complete eight-country / 80-subregion registry.
 *
 * Input record:
 * { countryCode, subregionId, today, seasonalPayload, historicalDays }
 *
 * Historical days must already be expanded from the ERA5 1991-2020 calendar-day
 * normals for this region and forecast dates. Missing values remain missing.
 * This function never fetches data, imputes values, or creates daily model forecasts.
 */
export function buildEightCountryRegionalOutlooks(regions) {
  if (!Array.isArray(regions)) throw new TypeError("regions must be an array");
  const ids = new Set();
  const countryCounts = Object.fromEntries([...EXPECTED_COUNTRIES].map(code => [code, 0]));
  const results = [];

  for (const input of regions) {
    const countryCode = input?.countryCode;
    const subregionId = input?.subregionId;
    if (!EXPECTED_COUNTRIES.has(countryCode)) {
      throw new Error("Unexpected or missing countryCode: " + String(countryCode));
    }
    if (typeof subregionId !== "string" || !subregionId.trim()) {
      throw new Error("Missing subregionId");
    }
    if (ids.has(subregionId)) throw new Error("Duplicate subregionId: " + subregionId);
    ids.add(subregionId);
    countryCounts[countryCode]++;

    try {
      const outlook = buildRegionalLongRangeOutlook(
        input.seasonalPayload || {},
        Array.isArray(input.historicalDays) ? input.historicalDays : [],
        input.today
      );
      results.push({
        countryCode,
        subregionId,
        status: outlook.coverage.complete ? "complete" : "partial",
        outlook
      });
    } catch (error) {
      results.push({
        countryCode,
        subregionId,
        status: "error",
        error: error instanceof Error ? error.message : String(error),
        outlook: null
      });
    }
  }

  const missingCountries = [...EXPECTED_COUNTRIES].filter(code => countryCounts[code] !== EXPECTED_COUNTRY_COUNTS[code]);
  if (regions.length !== 80 || missingCountries.length) {
    throw new Error(
      "Expected exactly 80 regions with country distribution JP37/KR6/CN7/VN6/TH7/MY8/SG1/ID8; " +
      "received " + regions.length + " regions; distribution=" + JSON.stringify(countryCounts)
    );
  }

  const complete = results.filter(row => row.status === "complete").length;
  const partial = results.filter(row => row.status === "partial").length;
  const errors = results.filter(row => row.status === "error").length;
  const horizon = {
    D17_D45: { expectedRegionDays: 80 * 29, representedRegionDays: 0 },
    D46_D90: { expectedRegionDays: 80 * 45, representedRegionDays: 0 }
  };
  for (const row of results) {
    if (!row.outlook) continue;
    horizon.D17_D45.representedRegionDays += row.outlook.coverage.byHorizon.D17_D45.representedDays;
    horizon.D46_D90.representedRegionDays += row.outlook.coverage.byHorizon.D46_D90.representedDays;
  }
  for (const value of Object.values(horizon)) {
    value.missingRegionDays = Math.max(0, value.expectedRegionDays - value.representedRegionDays);
    value.coveragePct = Number((value.representedRegionDays / value.expectedRegionDays * 100).toFixed(2));
  }

  return {
    schemaVersion: 1,
    engine: "ASIA_EIGHT_COUNTRY_D17_D90_REGIONAL_OUTLOOK",
    policy: "EC46 weekly D17-D45 + SEAS5 monthly D46-D90 + ERA5 1991-2020 same-calendar climatology",
    totalRegions: results.length,
    countryCounts,
    summary: { complete, partial, errors },
    horizon,
    regions: results
  };
}
