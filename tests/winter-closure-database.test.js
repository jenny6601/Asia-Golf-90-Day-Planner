import test from "node:test";
import assert from "node:assert/strict";
import { findWinterClosure } from "../assets/js/winter-closure-database.js";

const database = {
  activeClosures: [
    { subregionId: "JP-HKD-SAPPORO", startDate: "2026-11-04", endDate: "2027-04-23", courseName: "Sapporo Teine Golf Club", status: "confirmed" },
    { subregionId: "JP-HKD-NISEKO", startDate: "2026-10-01", endDate: null, courseName: "Niseko Village Golf Course", status: "confirmed_reopen_pending" }
  ]
};

test("winter closure lookup matches only the requested subregion and date interval", () => {
  assert.equal(findWinterClosure(database, "JP-HKD-SAPPORO", "2026-11-03"), null);
  assert.equal(findWinterClosure(database, "JP-HKD-SAPPORO", "2026-11-04").courseName, "Sapporo Teine Golf Club");
  assert.equal(findWinterClosure(database, "JP-HKD-SAPPORO", "2027-04-23").courseName, "Sapporo Teine Golf Club");
  assert.equal(findWinterClosure(database, "JP-HKD-SAPPORO", "2027-04-24"), null);
  assert.equal(findWinterClosure(database, "JP-HKD-NISEKO", "2027-02-01").courseName, "Niseko Village Golf Course");
  assert.equal(findWinterClosure(database, "KR-GW-01", "2027-02-01"), null);
});

test("winter closure lookup does not infer closure from a historical season", () => {
  const historicalOnly = { activeClosures: [], pendingRegions: [{ subregionId: "KR-GW-01", historicalPeriods: [{ startDate: "2025-12-22", endDate: "2026-02-20" }] }] };
  assert.equal(findWinterClosure(historicalOnly, "KR-GW-01", "2026-12-25"), null);
});
