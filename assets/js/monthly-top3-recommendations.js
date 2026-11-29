const EXPECTED_COUNTS = Object.freeze({ JP:37, KR:6, CN:7, VN:6, TH:7, MY:8, SG:1, ID:8 });
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY_MS = 86400000;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function validDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value + "T00:00:00Z"));
}
function dayOffset(start, end) {
  return Math.round((Date.parse(end + "T00:00:00Z") - Date.parse(start + "T00:00:00Z")) / DAY_MS);
}

/**
 * Validate the generated monthly Top 3 artifact against the live App directory.
 * This is a data-contract check only; it does not alter or render the App.
 */
export function validateMonthlyTop3AppContract(dataset, subregions) {
  assert(dataset && dataset.totalRegions === 80 && Array.isArray(dataset.regions),
    "Top 3 data must contain exactly 80 regions");
  assert(Array.isArray(subregions) && subregions.length === 80,
    "App subregion registry must contain exactly 80 subregions");
  const expectedKeys = new Set();
  const expectedCounts = Object.fromEntries(Object.keys(EXPECTED_COUNTS).map(code => [code, 0]));
  for (const region of subregions) {
    assert(region && EXPECTED_COUNTS[region.countryCode], "Unknown App subregion country: " + region?.countryCode);
    assert(typeof region.id === "string" && region.id, "App subregion is missing its ID");
    const key = region.countryCode + "|" + region.id;
    assert(!expectedKeys.has(key), "Duplicate App subregion: " + key);
    expectedKeys.add(key);
    expectedCounts[region.countryCode]++;
    assert(typeof region.label === "string" || typeof region.subregion === "string",
      "App subregion is missing its display label: " + key);
  }
  for (const [code, count] of Object.entries(EXPECTED_COUNTS)) {
    assert(expectedCounts[code] === count, code + " App registry count mismatch: " + expectedCounts[code]);
  }

  const actualKeys = new Set();
  const actualCounts = Object.fromEntries(Object.keys(EXPECTED_COUNTS).map(code => [code, 0]));
  let monthlyBuckets = 0, recommendations = 0;
  for (const region of dataset.regions) {
    const code = region.countryCode, id = region.subregionId;
    assert(EXPECTED_COUNTS[code], "Unknown Top 3 country: " + code);
    const key = code + "|" + id;
    assert(!actualKeys.has(key), "Duplicate Top 3 region: " + key);
    actualKeys.add(key);
    actualCounts[code]++;
    assert(expectedKeys.has(key), "Top 3 region is absent from App registry: " + key);
    assert(Array.isArray(region.monthlyRecommendations), "Missing monthly recommendations: " + key);
    const seenMonths = new Set();
    for (const month of region.monthlyRecommendations) {
      assert(MONTH_RE.test(month.month || ""), "Invalid departure month in " + key);
      assert(!seenMonths.has(month.month), "Duplicate month " + month.month + " in " + key);
      seenMonths.add(month.month);
      monthlyBuckets++;
      assert(typeof month.qualityLabelZh === "string" && month.qualityLabelZh.length > 0,
        "Missing quality label: " + key + " " + month.month);
      assert(month.displayPolicy && typeof month.displayPolicy.status === "string" &&
        typeof month.displayPolicy.guidanceZh === "string",
        "Missing monthly display policy: " + key + " " + month.month);
      assert(typeof month.climateReviewLabelZh === "string" && month.climateReviewLabelZh.length > 0,
        "Missing climate label: " + key + " " + month.month);
      assert(Array.isArray(month.recommendations) && month.recommendations.length <= 3,
        "Monthly recommendations must contain zero to three rows: " + key + " " + month.month);
      const ranks = new Set();
      for (const item of month.recommendations) {
        assert(Number.isInteger(item.rank) && item.rank >= 1 && item.rank <= 3 && !ranks.has(item.rank),
          "Invalid or duplicate Top 3 rank: " + key + " " + month.month);
        ranks.add(item.rank);
        assert(validDate(item.startDate) && validDate(item.endDate) &&
          item.startDate.slice(0, 7) === month.month && dayOffset(item.startDate, item.endDate) === 4,
          "Invalid five-day departure window: " + key + " " + month.month);
        assert(Array.isArray(item.golfDates) && item.golfDates.length === 3 &&
          item.golfDates[0] === addDays(item.startDate, 1) &&
          item.golfDates[1] === addDays(item.startDate, 2) &&
          item.golfDates[2] === addDays(item.startDate, 3),
          "Golf dates must be travel days 2-4: " + key + " " + month.month);
        assert(item.displayPolicy && typeof item.displayPolicy.status === "string" &&
          typeof item.displayPolicy.labelZh === "string",
          "Missing recommendation display policy: " + key + " " + month.month);
        assert(typeof item.confidence === "string" && Number.isFinite(item.planningScore),
          "Missing source confidence or planning score: " + key + " " + month.month);
        recommendations++;
      }
    }
  }
  for (const [code, count] of Object.entries(EXPECTED_COUNTS)) {
    assert(actualCounts[code] === count, code + " Top 3 region count mismatch: " + actualCounts[code]);
  }
  assert(actualKeys.size === expectedKeys.size && [...expectedKeys].every(key => actualKeys.has(key)),
    "Top 3 data and App registry do not contain the same 80 subregions");
  assert(monthlyBuckets === dataset.monthlyRegionBuckets,
    "Monthly bucket total mismatch: " + monthlyBuckets);
  assert(recommendations === dataset.totalRecommendations,
    "Recommendation total mismatch: " + recommendations);
  return { valid: true, regions: actualKeys.size, monthlyBuckets, recommendations, countryCounts: actualCounts };
}

function addDays(date, count) {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + count);
  return d.toISOString().slice(0, 10);
}

/** Return one subregion/month row; null means no matching data, never a guessed fallback. */
export function getMonthlyTop3(dataset, { countryCode, subregionId, month } = {}) {
  if (!countryCode || !subregionId || !MONTH_RE.test(month || "")) return null;
  const region = dataset?.regions?.find(row =>
    row.countryCode === countryCode && row.subregionId === subregionId
  );
  if (!region) return null;
  return region.monthlyRecommendations?.find(row => row.month === month) || null;
}

/** Attach trusted directory labels without changing source recommendation fields. */
export function resolveMonthlyTop3Label(monthlyRow, subregion) {
  if (!monthlyRow || !subregion) return null;
  return {
    ...monthlyRow,
    countryNameZh: subregion.countryNameZh || "",
    regionLabel: subregion.label || subregion.subregion || subregion.id,
    subregionId: subregion.id,
    countryCode: subregion.countryCode
  };
}
