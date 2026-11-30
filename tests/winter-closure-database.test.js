import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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


test("the committed winter-closure database has valid course-specific date boundaries",()=>{
  const actual = JSON.parse(readFileSync(new URL("../config/global/winter-closure-database.json", import.meta.url), "utf8"));
  assert.equal(actual.activeClosures.length, 5);
  const ids = new Set();
  for (const record of actual.activeClosures) {
    assert.ok(record.id && record.courseId && record.courseName && record.subregionId);
    assert.ok(!ids.has(record.id), "duplicate closure id: " + record.id);
    ids.add(record.id);
    assert.equal(record.startDate.split("-").length, 3);
    assert.equal(record.startDate.length, 10);
    if (record.endDate) assert.ok(record.endDate >= record.startDate);
    if (record.reopenDate && record.endDate) assert.ok(record.reopenDate > record.endDate);
    assert.ok(record.sourceUrl);
    assert.equal(findWinterClosure(actual, record.subregionId, record.startDate)?.courseId, record.courseId);
    assert.equal(findWinterClosure(actual, record.subregionId, record.startDate.slice(0, 8) + String(Number(record.startDate.slice(8)) - 1).padStart(2, "0")), null);
    if (record.endDate) {
      assert.equal(findWinterClosure(actual, record.subregionId, record.endDate)?.courseId, record.courseId);
      assert.equal(findWinterClosure(actual, record.subregionId, record.reopenDate || record.endDate.slice(0, 8) + String(Number(record.endDate.slice(8)) + 1).padStart(2, "0")), null);
    }
  }
  for (const pending of actual.pendingRegions) {
    assert.equal(findWinterClosure(actual, pending.subregionId, "2027-01-15"), null);
  }
});
