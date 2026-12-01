import { mkdir, readFile, writeFile } from "node:fs/promises";

const registry = JSON.parse(await readFile(
  new URL("../config/global/weather-subregions.json", import.meta.url), "utf8"
));
const expectedCountries = ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"];
const expectedCounts = { JP: 37, KR: 6, CN: 7, VN: 6, TH: 7, MY: 8, SG: 1, ID: 8 };
const regions = registry.countries.flatMap(country =>
  country.subregions.map(region => ({ ...region, countryCode: country.countryCode }))
);
const failures = [];
const warnings = [];
const countryCodes = registry.countries.map(country => country.countryCode);
const counts = Object.fromEntries(expectedCountries.map(code => [
  code, regions.filter(region => region.countryCode === code).length
]));
const duplicateIds = regions.map(region => region.id)
  .filter((id, index, all) => all.indexOf(id) !== index);
const missingCoordinates = [];
const invalidCoordinates = [];
const missingTimezones = [];
const missingRepresentativeCourses = [];
const notClimateEligible = [];

for (const region of regions) {
  const point = region.candidateCoordinates ?? {};
  if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) {
    missingCoordinates.push(region.id);
  } else if (point.latitude < -90 || point.latitude > 90 ||
             point.longitude < -180 || point.longitude > 180) {
    invalidCoordinates.push(region.id);
  }
  if (!point.timezone) missingTimezones.push(region.id);
  if (!region.representativeCourseId) missingRepresentativeCourses.push(region.id);
  if (region.regionalClimateEligible !== true) notClimateEligible.push(region.id);
}
const okinawa = regions.filter(region =>
  region.countryCode === "JP" &&
  /OKI|OKINAWA|MIYAKO|YAEYAMA/i.test([
    region.id, region.region, region.subregion, region.regionDisplayName
  ].join(" "))
).map(region => region.id);

if (regions.length !== 80) failures.push(`Expected 80 regions; found ${regions.length}`);
if (countryCodes.length !== 8 ||
    expectedCountries.some(code => !countryCodes.includes(code)) ||
    countryCodes.some(code => !expectedCountries.includes(code))) {
  failures.push("Country registry must contain exactly the configured eight countries");
}
for (const [code, expected] of Object.entries(expectedCounts)) {
  if (counts[code] !== expected) failures.push(`${code} region count expected ${expected}; found ${counts[code]}`);
}
if (duplicateIds.length) failures.push("Duplicate region IDs: " + duplicateIds.join(", "));
if (missingCoordinates.length) failures.push("Missing representative coordinates: " + missingCoordinates.join(", "));
if (invalidCoordinates.length) failures.push("Invalid representative coordinates: " + invalidCoordinates.join(", "));
if (missingTimezones.length) failures.push("Missing timezones: " + missingTimezones.join(", "));
if (missingRepresentativeCourses.length) failures.push("Missing representative course IDs: " + missingRepresentativeCourses.join(", "));
if (notClimateEligible.length) failures.push("Regions not marked regional-climate-eligible: " + notClimateEligible.join(", "));
if (okinawa.length !== 5) failures.push(`Okinawa must remain five separately registered subregions; found ${okinawa.length}`);

const report = {
  schemaVersion: 1,
  auditId: "B2.13.9-80-REGION-REGISTRY-ACCEPTANCE",
  auditedAt: new Date().toISOString(),
  status: failures.length ? "failed" : "pass",
  scope: "Static registry and regional-climate readiness only; no provider requests and no production activation",
  expectedCountryCodes: expectedCountries,
  countryCounts: counts,
  totalRegions: regions.length,
  checks: {
    exactlyEightCountries: failures.every(item => !item.includes("eight countries")),
    exactlyEightyRegions: regions.length === 80,
    expectedPerCountryCounts: Object.keys(expectedCounts).every(code => counts[code] === expectedCounts[code]),
    uniqueRegionIds: duplicateIds.length === 0,
    representativeCoordinatesPresentAndValid: missingCoordinates.length === 0 && invalidCoordinates.length === 0,
    timezonesPresent: missingTimezones.length === 0,
    representativeCourseIdsPresent: missingRepresentativeCourses.length === 0,
    regionalClimateEligibility: notClimateEligible.length === 0,
    okinawaSeparatedIntoFiveRegions: okinawa.length === 5
  },
  exceptions: {
    duplicateIds, missingCoordinates, invalidCoordinates, missingTimezones,
    missingRepresentativeCourses, notClimateEligible
  },
  japanOkinawaRegionIds: okinawa,
  policy: {
    rawSeasonalSignalsModified: false,
    anomalyCorrectionsAttempted: false,
    interpolationOrImputation: false,
    indonesiaOrMalaysiaAnomalyRechecks: false,
    era5LandUsed: false,
    seas5HindcastUsed: false,
    stationSourcesConnected: false,
    productionUiChanged: false,
    productionDeployment: false,
    providerDataRefetched: false
  },
  limitation: "This acceptance verifies registry structure and regional-climate readiness only. It does not prove live EC46/SEAS5 data freshness, daily forecast accuracy, or golf playability."
};

await mkdir(new URL("../artifacts/b2-13/", import.meta.url), { recursive: true });
await writeFile(
  new URL("../artifacts/b2-13/80-region-registry-acceptance.json", import.meta.url),
  JSON.stringify(report, null, 2) + "\n"
);
console.log(JSON.stringify({
  auditId: report.auditId,
  status: report.status,
  totalRegions: report.totalRegions,
  countryCounts: report.countryCounts,
  checks: report.checks,
  exceptions: report.exceptions,
  output: "artifacts/b2-13/80-region-registry-acceptance.json"
}, null, 2));
if (report.status !== "pass") process.exitCode = 1;
