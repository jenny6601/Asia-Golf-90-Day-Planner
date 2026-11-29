import fs from "node:fs/promises";
import path from "node:path";

const ROOT = process.cwd();
const REGISTRY = path.join(ROOT, "config/global/weather-subregions.json");
const OUT = path.join(ROOT, "public/data/long-range/era5-1991-2020-snow-normals.json");
const CHECKPOINT_DIR = path.join(ROOT, "tmp/snow-normals-checkpoints");
const API = "https://archive-api.open-meteo.com/v1/archive";
const START = "1991-01-01";
const END = "2020-12-31";
const THRESHOLD_CM = 0.1;

const registry = JSON.parse(await fs.readFile(REGISTRY, "utf8"));
const regions = registry.countries
  .filter(country => ["JP", "KR"].includes(country.countryCode))
  .flatMap(country => (country.subregions || []).map(region => ({
    ...region,
    countryCode: country.countryCode
  })));
if (regions.length !== 43) throw new Error(`Expected 43 JP/KR regions, found ${regions.length}`);

const dateKeys = Array.from({ length: 365 }, (_, index) => {
  const date = new Date(Date.UTC(2001, 0, index + 1));
  return date.toISOString().slice(5, 10);
});
const dayIndex = new Map(dateKeys.map((key, index) => [key, index + 1]));

async function fetchRegion(region) {
  const point = region.candidateCoordinates;
  const latitude = Number(point?.latitude);
  const longitude = Number(point?.longitude);
  const timezone = point?.timezone || (region.countryCode === "KR" ? "Asia/Seoul" : "Asia/Tokyo");
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error(`Missing representative coordinate: ${region.id}`);
  }
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    start_date: START,
    end_date: END,
    daily: "snowfall_sum",
    timezone,
    precipitation_unit: "mm",
    models: "era5"
  });
  let response;
  for (let attempt = 0; attempt < 5; attempt++) {
    response = await fetch(API + "?" + params, { headers: { accept: "application/json" } });
    if (response.ok) break;
    if (![429, 500, 502, 503, 504].includes(response.status) || attempt === 4) {
      throw new Error(`ERA5 API ${region.id}: HTTP ${response.status} ${await response.text()}`);
    }
    await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1)));
  }
  const payload = await response.json();
  const dates = payload.daily?.time;
  const values = payload.daily?.snowfall_sum;
  if (!Array.isArray(dates) || !Array.isArray(values) || dates.length !== values.length || dates.length < 10950) {
    throw new Error(`Incomplete ERA5 snowfall series for ${region.id}: ${dates?.length ?? 0} days`);
  }
  const samples = new Map(dateKeys.map(key => [key, []]));
  for (let i = 0; i < dates.length; i++) {
    const key = dates[i].slice(5, 10);
    if (key === "02-29") continue;
    if (!samples.has(key)) continue;
    const value = values[i];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) samples.get(key).push(value);
  }
  const daily = dateKeys.map((key, index) => {
    const valuesForDay = samples.get(key);
    if (valuesForDay.length < 29) throw new Error(`Insufficient daily samples for ${region.id} ${key}: ${valuesForDay.length}`);
    const mean = valuesForDay.reduce((sum, value) => sum + value, 0) / valuesForDay.length;
    const snowDays = valuesForDay.filter(value => value >= THRESHOLD_CM).length;
    return {
      dayOfYear: index + 1,
      monthDay: key,
      snowfallMeanCm: Number(mean.toFixed(3)),
      snowfallDayFrequency: Number((snowDays / valuesForDay.length * 100).toFixed(1)),
      sampleYears: valuesForDay.length
    };
  });
  return {
    id: region.id,
    countryCode: region.countryCode,
    label: region.label,
    latitude,
    longitude,
    timezone,
    status: "complete",
    daily
  };
}

await fs.mkdir(CHECKPOINT_DIR, { recursive: true });
const completed = {};
for (let i = 0; i < regions.length; i++) {
  const region = regions[i];
  console.log(`[${i + 1}/${regions.length}] ${region.id}`);
  completed[region.id] = await fetchRegion(region);
  if ((i + 1) % 10 === 0 || i + 1 === regions.length) {
    const checkpoint = {
      schemaVersion: 1,
      provider: "Open-Meteo Historical Weather API",
      model: "ERA5",
      referencePeriod: "1991-2020",
      snowfallDayThresholdCm: THRESHOLD_CM,
      regionCount: Object.keys(completed).length,
      regions: completed
    };
    const file = path.join(CHECKPOINT_DIR, `snow-normals-${String(i + 1).padStart(2, "0")}-of-43.json`);
    await fs.writeFile(file, JSON.stringify(checkpoint));
    console.log(`Checkpoint saved: ${i + 1}/43`);
  }
  await new Promise(resolve => setTimeout(resolve, 250));
}

const dataset = {
  schemaVersion: 1,
  provider: "Open-Meteo Historical Weather API",
  model: "ERA5 reanalysis",
  referencePeriod: "1991-2020",
  startDate: START,
  endDate: END,
  snowfallUnit: "cm",
  snowfallDayThresholdCm: THRESHOLD_CM,
  regionCount: Object.keys(completed).length,
  regions: completed
};
if (dataset.regionCount !== 43) throw new Error("Final dataset region count mismatch");
for (const region of Object.values(completed)) {
  if (region.status !== "complete" || region.daily.length !== 365 ||
      region.daily.some((row, index) => row.dayOfYear !== index + 1 || row.sampleYears < 29)) {
    throw new Error(`Final validation failed: ${region.id}`);
  }
}
await fs.mkdir(path.dirname(OUT), { recursive: true });
await fs.writeFile(OUT, JSON.stringify(dataset));
console.log(`SUCCESS: validated ${dataset.regionCount} regions × 365 calendar days`);
