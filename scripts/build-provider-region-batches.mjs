import fs from "node:fs/promises";

const ROOT = new URL("../", import.meta.url);
export const COUNTRY_ORDER = ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"];
export const EXPECTED_COUNTRY_COUNTS = Object.freeze({
  JP: 37, KR: 6, CN: 7, VN: 6, TH: 7, MY: 8, SG: 1, ID: 8
});

export function buildRegionBatches(courses, batchSize = 10) {
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new Error("batchSize must be a positive integer");
  }
  const regions = courses.filter(course =>
    course.regionalRepresentative === true &&
    COUNTRY_ORDER.includes(course.countryCode)
  );
  const counts = Object.fromEntries(COUNTRY_ORDER.map(code => [
    code, regions.filter(region => region.countryCode === code).length
  ]));
  if (regions.length !== 80) {
    throw new Error(`Expected exactly 80 regional representatives; found ${regions.length}`);
  }
  for (const code of COUNTRY_ORDER) {
    if (counts[code] !== EXPECTED_COUNTRY_COUNTS[code]) {
      throw new Error(`Unexpected ${code} representative count: expected ${EXPECTED_COUNTRY_COUNTS[code]}, found ${counts[code]}`);
    }
  }

  const ids = regions.map(region => region.id);
  if (ids.some(id => !id) || new Set(ids).size !== ids.length) {
    throw new Error("Regional representative IDs must be present and unique");
  }
  for (const region of regions) {
    if (!region.subregionId) throw new Error(`Missing subregionId for ${region.id}`);
    if (!Number.isFinite(region.latitude) || !Number.isFinite(region.longitude)) {
      throw new Error(`Missing usable coordinates for ${region.id}`);
    }
  }

  const order = new Map(COUNTRY_ORDER.map((code, index) => [code, index]));
  regions.sort((a, b) =>
    order.get(a.countryCode) - order.get(b.countryCode) ||
    a.subregionId.localeCompare(b.subregionId) ||
    a.id.localeCompare(b.id)
  );

  const batches = [];
  for (let offset = 0; offset < regions.length; offset += batchSize) {
    const batchRegions = regions.slice(offset, offset + batchSize);
    batches.push({
      batch: batches.length + 1,
      regionCount: batchRegions.length,
      countryCounts: Object.fromEntries(COUNTRY_ORDER.map(code => [
        code, batchRegions.filter(region => region.countryCode === code).length
      ]).filter(([, count]) => count > 0)),
      regions: batchRegions.map(region => ({
        id: region.id,
        countryCode: region.countryCode,
        subregionId: region.subregionId,
        representativeCourseId: region.id,
        latitude: region.latitude,
        longitude: region.longitude,
        timezone: region.regionalClimateTimezone || region.timezone || null
      }))
    });
  }

  const flattened = batches.flatMap(batch => batch.regions);
  if (flattened.length !== regions.length ||
      new Set(flattened.map(region => region.id)).size !== regions.length) {
    throw new Error("Batch manifest has omissions or duplicate region IDs");
  }

  return {
    schemaVersion: 1,
    purpose: "provider-forecast-snapshot-batches",
    generatedAt: null,
    batchSize,
    totalRegions: regions.length,
    totalBatches: batches.length,
    countryOrder: COUNTRY_ORDER,
    countryCounts: counts,
    batches
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const courses = JSON.parse(await fs.readFile(
    new URL("config/global/courses.json", ROOT), "utf8"
  ));
  const manifest = buildRegionBatches(courses, Number(process.env.BATCH_SIZE || 10));
  console.log(JSON.stringify(manifest, null, 2));
  console.error(`Validated ${manifest.totalRegions} regions in ${manifest.totalBatches} deterministic batches; no API calls made.`);
}
