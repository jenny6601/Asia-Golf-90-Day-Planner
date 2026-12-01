/**
 * Validate and select region-scoped historical daily analog archives.
 * Partial acquisition is supported: a region is enabled only when its own
 * complete archive is listed in the manifest and passes the schema checks.
 */
const EXPECTED_REGIONS = 79;
const EXPECTED_DAYS = 10958;

export function getCompletedAnalogRegionIds(manifest, regions) {
  if (!manifest || manifest.recordType !== "asia-eight-country-daily-analog-history-manifest" ||
      manifest.provider !== "Open-Meteo Historical Weather API" ||
      manifest.model !== "ERA5 reanalysis" ||
      manifest.referencePeriod !== "1991-2020" ||
      manifest.expectedRegions !== EXPECTED_REGIONS ||
      manifest.expectedDaysPerRegion !== EXPECTED_DAYS ||
      !Array.isArray(manifest.completedRegionIds)) {
    throw new Error("Invalid regional daily analog history manifest");
  }
  const expected = new Set(regions.map(region => region.id));
  const completed = manifest.completedRegionIds;
  if (new Set(completed).size !== completed.length) {
    throw new Error("Duplicate region IDs in analog history manifest");
  }
  const unexpected = completed.filter(id => !expected.has(id));
  if (unexpected.length) throw new Error("Unexpected analog history region IDs: " + unexpected.join(","));
  if (manifest.status === "complete" && completed.length !== EXPECTED_REGIONS) {
    throw new Error("Manifest marked complete before all 79 active regions were acquired");
  }
  return new Set(completed);
}

export function validateRegionalAnalogArchive(archive, regionId) {
  if (archive?.recordType !== "regional-daily-analog-history" ||
      archive.regionId !== regionId ||
      archive.source?.provider !== "Open-Meteo Historical Weather API" ||
      archive.source?.model !== "ERA5 reanalysis" ||
      archive.source?.referencePeriod !== "1991-2020" ||
      archive.daily?.time?.length !== EXPECTED_DAYS ||
      archive.daily?.precipitationMm?.length !== EXPECTED_DAYS ||
      archive.daily?.temperatureMinC?.length !== EXPECTED_DAYS ||
      archive.daily?.temperatureMaxC?.length !== EXPECTED_DAYS) {
    throw new Error("Invalid daily analog history archive for " + regionId);
  }
  return archive;
}
