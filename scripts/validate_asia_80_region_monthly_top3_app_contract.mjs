import fs from "node:fs/promises";
import { validateMonthlyTop3AppContract } from "../assets/js/monthly-top3-recommendations.js";

const dataPath = process.argv[2] || "artifacts/asia-80-region-monthly-top3-final.json";
const registryPath = process.argv[3] || "config/global/weather-subregions.json";
const coursesPath = process.argv[4] || "config/global/courses.json";
const [dataset, registry, courses] = await Promise.all([
  fs.readFile(dataPath, "utf8").then(JSON.parse),
  fs.readFile(registryPath, "utf8").then(JSON.parse),
  fs.readFile(coursesPath, "utf8").then(JSON.parse)
]);
const subregions = registry.countries.flatMap(country =>
  (country.subregions || []).map(row => ({
    ...row, countryCode: country.countryCode, countryNameZh: country.countryNameZh
  }))
);
const byCourse = new Map(courses.map(course => [course.id, course]));
for (const subregion of subregions) {
  const representative = byCourse.get(subregion.representativeCourseId);
  if (!representative) throw new Error("Missing representative course: " + subregion.id);
  if (representative.countryCode !== subregion.countryCode ||
      representative.subregionId !== subregion.id) {
    throw new Error("Representative course mapping mismatch: " + subregion.id);
  }
}
const result = validateMonthlyTop3AppContract(dataset, subregions);
console.log(JSON.stringify({
  ...result,
  product: dataset.product,
  source: dataset.source,
  artifact: dataPath,
  representativeCourseMappings: subregions.length,
  note: "Data contract validation only; no App UI or production deployment performed."
}, null, 2));
