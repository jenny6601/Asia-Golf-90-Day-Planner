import fs from "node:fs/promises";
import { execFileSync } from "node:child_process";

const ROOT = new URL("../", import.meta.url);
const OUT_DIR = new URL("../public/data/long-range/analog-daily-history/", import.meta.url);
const MANIFEST_URL = new URL("manifest.json", OUT_DIR);
const OUT_PATH = "public/data/long-range/analog-daily-history";
const BRANCH = "asia-eight-country-shared-engine";
// Uses the existing ERA5 reanalysis source only; ERA5-Land is not requested.
const START_YEAR = 1991;
const END_YEAR = 2020;
const BATCH_SIZE = 10;
const DAILY_FIELDS = ["temperature_2m_max", "temperature_2m_min", "precipitation_sum"];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const expectedDays = (start, end) => {
  const out = [];
  for (let t = Date.parse(start + "T12:00:00Z"), last = Date.parse(end + "T12:00:00Z"); t <= last; t += 86400000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
};
const isNumberOrNull = value => value === null || (typeof value === "number" && Number.isFinite(value));

const [registry, courses] = await Promise.all([
  fs.readFile(new URL("../config/global/weather-subregions.json", import.meta.url), "utf8").then(JSON.parse),
  fs.readFile(new URL("../config/global/courses.json", import.meta.url), "utf8").then(JSON.parse)
]);
const courseIds = new Set(courses.map(course => course.id));
const countries = (registry.countries ?? []).map(country => country.countryCode).sort();
if (JSON.stringify(countries) !== JSON.stringify(["CN", "ID", "JP", "KR", "MY", "SG", "TH", "VN"])) {
  throw new Error("Expected exactly the eight approved countries");
}
const registered = registry.countries.flatMap(country =>
  (country.subregions ?? []).map(region => ({ ...region, countryCode: country.countryCode }))
);
const regions = registered.filter(region => region.forecastExcluded !== true);

// Resume missing coverage with Korea and the remaining Okinawa subregions first.
// Existing valid archives are still skipped, and checkpoints remain every 10 regions.
const priorityRegionIds = new Set([
  "KR-CAP-01", "KR-GW-01", "KR-CC-01", "KR-YN-01", "KR-HN-01", "KR-JJ-01",
  "JP-OKI-MAIN-CENTRAL", "JP-OKI-MAIN-SOUTH", "JP-OKI-OUTER-ISLANDS"
]);
const registryOrder = new Map(regions.map((region, index) => [region.id, index]));
regions.sort((a, b) =>
  Number(!priorityRegionIds.has(a.id)) - Number(!priorityRegionIds.has(b.id)) ||
  registryOrder.get(a.id) - registryOrder.get(b.id)
);
console.log("Priority history regions:", regions
  .filter(region => priorityRegionIds.has(region.id))
  .map(region => region.id)
  .join(", "));
const excluded = registered.filter(region => region.forecastExcluded === true);
if (registered.length !== 80 || regions.length !== 79 ||
    excluded.length !== 1 || excluded[0].id !== "JP-OKI-YAEYAMA") {
  throw new Error("Expected 79 active regions and Yaeyama as the only excluded region");
}
for (const region of regions) {
  const point = region.candidateCoordinates ?? {};
  if (!region.id || !courseIds.has(region.representativeCourseId) ||
      !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude) ||
      typeof point.timezone !== "string" || !point.timezone) {
    throw new Error("Invalid representative point: " + region.id);
  }
}

async function loadManifest() {
  try {
    return JSON.parse(await fs.readFile(MANIFEST_URL, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return {
      schemaVersion: 1,
      recordType: "asia-eight-country-daily-analog-history-manifest",
      provider: "Open-Meteo Historical Weather API",
      model: "ERA5 reanalysis",
      referencePeriod: "1991-2020",
      expectedRegions: 79,
      expectedDaysPerRegion: 10958,
      completedRegionIds: [],
      failedRegionIds: [],
      excludedRegionIds: ["JP-OKI-YAEYAMA"],
      status: "in-progress"
    };
  }
}
function validateArchive(archive, region) {
  const daily = archive?.daily;
  if (archive?.schemaVersion !== 1 || archive?.recordType !== "regional-daily-analog-history" ||
      archive.regionId !== region.id || archive.countryCode !== region.countryCode ||
      archive.source?.model !== "ERA5 reanalysis" || archive.source?.provider !== "Open-Meteo Historical Weather API" ||
      archive.source?.referencePeriod !== "1991-2020" ||
      !daily || !Array.isArray(daily.time) || daily.time.length !== 10958) {
    throw new Error("Archive metadata/length invalid: " + region.id);
  }
  for (const key of ["precipitationMm", "temperatureMinC", "temperatureMaxC"]) {
    if (!Array.isArray(daily[key]) || daily[key].length !== 10958 ||
        !daily[key].every(isNumberOrNull)) {
      throw new Error("Archive daily field invalid: " + region.id + " " + key);
    }
  }
  if (daily.time[0] !== "1991-01-01" || daily.time.at(-1) !== "2020-12-31") {
    throw new Error("Archive date boundaries invalid: " + region.id);
  }
  for (let i = 1; i < daily.time.length; i++) {
    if (Date.parse(daily.time[i] + "T12:00:00Z") -
        Date.parse(daily.time[i - 1] + "T12:00:00Z") !== 86400000) {
      throw new Error("Archive contains a date gap: " + region.id + " at " + i);
    }
  }
  return true;
}
async function fetchPeriod(batch, start, end) {
  const params = new URLSearchParams({
    latitude: batch.map(region => String(region.candidateCoordinates.latitude)).join(","),
    longitude: batch.map(region => String(region.candidateCoordinates.longitude)).join(","),
    start_date: start,
    end_date: end,
    daily: DAILY_FIELDS.join(","),
    timezone: batch.map(region => region.candidateCoordinates.timezone).join(","),
    temperature_unit: "celsius",
    precipitation_unit: "mm",
    models: "era5"
  });
  const url = "https://archive-api.open-meteo.com/v1/archive?" + params.toString();
  let lastError = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 300);
        if (response.status !== 429 && response.status < 500) {
          throw new Error("ERA5 Archive HTTP " + response.status + ": " + detail);
        }
        const retryAfter = Number(response.headers.get("retry-after"));
        const delay = Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(90000, retryAfter * 1000)
          : Math.min(60000, 5000 * (2 ** attempt));
        lastError = new Error("ERA5 Archive HTTP " + response.status);
        if (attempt < 5) await sleep(delay);
        continue;
      }
      const payload = await response.json();
      const items = Array.isArray(payload) ? payload : [payload];
      if (items.length !== batch.length) throw new Error("ERA5 response count mismatch for " + start);
      const expected = expectedDays(start, end);
      for (let i = 0; i < items.length; i++) {
        const daily = items[i]?.daily;
        if (!daily || !Array.isArray(daily.time) ||
            daily.time.length !== expected.length ||
            daily.time[0] !== expected[0] || daily.time.at(-1) !== expected.at(-1) ||
            !DAILY_FIELDS.every(key => Array.isArray(daily[key]) && daily[key].length === expected.length)) {
          throw new Error("ERA5 daily response validation failed: " + batch[i].id + " " + start);
        }
        for (let j = 0; j < expected.length; j++) {
          if (daily.time[j] !== expected[j]) throw new Error("ERA5 date axis gap: " + batch[i].id + " " + daily.time[j]);
          for (const key of DAILY_FIELDS) {
            if (!isNumberOrNull(daily[key][j])) throw new Error("Invalid daily value: " + batch[i].id + " " + key);
          }
        }
      }
      return items.map(item => item.daily);
    } catch (error) {
      lastError = error;
      if (error.message?.startsWith("ERA5 Archive HTTP 4") && !error.message.includes("429")) throw error;
      const delay = Math.min(60000, 5000 * (2 ** attempt));
      console.warn("ERA5 period retry", start, end, attempt + 1, error.message);
      if (attempt < 5) await sleep(delay);
    }
  }
  throw new Error("ERA5 period retry limit exceeded " + start + "–" + end + ": " + (lastError?.message ?? "unknown"));
}
async function saveBatchArchives(batch, merged, batchIndex, manifest) {
  await fs.mkdir(OUT_DIR, { recursive: true });
  for (let index = 0; index < batch.length; index++) {
    const region = batch[index];
    const daily = merged[index];
    const expected = 10958;
    if (daily.time.length !== expected ||
        !["precipitationMm", "temperatureMinC", "temperatureMaxC"].every(key => daily[key].length === expected)) {
      throw new Error("Combined 30-year daily sequence incomplete: " + region.id);
    }
    const archive = {
      schemaVersion: 1,
      recordType: "regional-daily-analog-history",
      regionId: region.id,
      countryCode: region.countryCode,
      representativeCourseId: region.representativeCourseId,
      latitude: region.candidateCoordinates.latitude,
      longitude: region.candidateCoordinates.longitude,
      timezone: region.candidateCoordinates.timezone,
      source: {
        provider: "Open-Meteo Historical Weather API",
        model: "ERA5 reanalysis",
        referencePeriod: "1991-2020",
        dailyFields: ["precipitation_sum", "temperature_2m_min", "temperature_2m_max"],
        wetDayThresholdMm: 1
      },
      quality: {
        expectedDays: expected,
        observedDays: daily.time.length,
        dateAxisComplete: true,
        missingPrecipitationDays: daily.precipitationMm.filter(value => value === null).length,
        missingTemperatureDays: daily.temperatureMinC.filter((value, i) =>
          value === null || daily.temperatureMaxC[i] === null).length
      },
      daily
    };
    validateArchive(archive, region);
    const path = new URL(region.id + ".json", OUT_DIR);
    const temp = new URL(region.id + ".json.tmp", OUT_DIR);
    await fs.writeFile(temp, JSON.stringify(archive));
    await fs.rename(temp, path);
    manifest.completedRegionIds = [...new Set([...manifest.completedRegionIds, region.id])].sort();
    console.log("Saved daily history archive", region.id, batchIndex + 1, "/", Math.ceil(regions.length / BATCH_SIZE));
  }
  manifest.failedRegionIds = [];
  manifest.completedRegions = manifest.completedRegionIds.length;
  manifest.coveragePct = Math.round(manifest.completedRegions / manifest.expectedRegions * 1000) / 10;
  manifest.status = manifest.completedRegions === manifest.expectedRegions ? "complete" : "in-progress";
  manifest.updatedAt = new Date().toISOString();
  const tempManifest = new URL("manifest.json.tmp", OUT_DIR);
  await fs.writeFile(tempManifest, JSON.stringify(manifest, null, 2) + "\n");
  await fs.rename(tempManifest, MANIFEST_URL);
}
async function commitBatch(batchIndex) {
  if (process.env.GITHUB_ACTIONS !== "true") return;
  execFileSync("git", ["add", OUT_PATH], { stdio: "inherit" });
  try {
    execFileSync("git", ["commit", "-m", "Save ERA5 daily analog history batch " + (batchIndex + 1)], { stdio: "inherit" });
  } catch (error) {
    if (!String(error.message).includes("exit code 1")) throw error;
    console.log("No new archive files to commit for batch", batchIndex + 1);
    return;
  }
  let pushed = false;
  for (let attempt = 0; attempt < 4 && !pushed; attempt++) {
    execFileSync("git", ["fetch", "origin", BRANCH], { stdio: "inherit" });
    execFileSync("git", ["rebase", "origin/" + BRANCH], { stdio: "inherit" });
    try {
      execFileSync("git", ["push", "origin", "HEAD:" + BRANCH], { stdio: "inherit" });
      pushed = true;
    } catch (error) {
      if (attempt === 3) throw error;
      console.warn("Branch advanced during checkpoint push; retrying after fetch/rebase", attempt + 1);
      await sleep(2500 * (attempt + 1));
    }
  }
  console.log("Committed historical sequence checkpoint after batch", batchIndex + 1);
}

const manifest = await loadManifest();
const existingIds = new Set();
for (const region of regions) {
  try {
    const archive = JSON.parse(await fs.readFile(new URL(region.id + ".json", OUT_DIR), "utf8"));
    validateArchive(archive, region);
    existingIds.add(region.id);
  } catch (error) {
    if (error.code !== "ENOENT") console.warn("Will rebuild invalid/missing archive:", region.id, error.message);
  }
}
manifest.completedRegionIds = [...existingIds].sort();
manifest.completedRegions = existingIds.size;
manifest.coveragePct = Math.round(existingIds.size / 79 * 1000) / 10;
manifest.status = existingIds.size === 79 ? "complete" : "in-progress";
await fs.mkdir(OUT_DIR, { recursive: true });
for (let offset = 0; offset < regions.length; offset += BATCH_SIZE) {
  const batch = regions.slice(offset, offset + BATCH_SIZE);
  const batchIndex = offset / BATCH_SIZE;
  if (batch.every(region => existingIds.has(region.id))) {
    console.log("Skipping complete daily sequence batch", batchIndex + 1);
    continue;
  }
  const merged = batch.map(() => ({
    time: [],
    precipitationMm: [],
    temperatureMinC: [],
    temperatureMaxC: []
  }));
  for (let year = START_YEAR; year <= END_YEAR; year += 5) {
    const start = year + "-01-01";
    const end = Math.min(year + 4, END_YEAR) + "-12-31";
    const dailyRows = await fetchPeriod(batch, start, end);
    for (let i = 0; i < batch.length; i++) {
      const daily = dailyRows[i];
      merged[i].time.push(...daily.time);
      merged[i].precipitationMm.push(...daily.precipitation_sum);
      merged[i].temperatureMinC.push(...daily.temperature_2m_min);
      merged[i].temperatureMaxC.push(...daily.temperature_2m_max);
    }
    console.log("Historical ERA5 daily segment complete", start, end, "batch", batchIndex + 1);
    await sleep(1800);
  }
  await saveBatchArchives(batch, merged, batchIndex, manifest);
  await commitBatch(batchIndex);
}
if (manifest.completedRegionIds.length !== 79 || manifest.status !== "complete") {
  throw new Error("Daily analog history archive coverage incomplete: " +
    manifest.completedRegionIds.length + "/79");
}
console.log(JSON.stringify({
  status: manifest.status,
  regions: manifest.completedRegionIds.length,
  excludedRegionIds: manifest.excludedRegionIds,
  referencePeriod: manifest.referencePeriod,
  dailyRecords: manifest.completedRegionIds.length * 10958,
  manifest: "public/data/long-range/analog-daily-history/manifest.json"
}, null, 2));
