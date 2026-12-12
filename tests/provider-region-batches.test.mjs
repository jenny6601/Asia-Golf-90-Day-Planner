import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { buildRegionBatches, EXPECTED_COUNTRY_COUNTS } from "../scripts/build-provider-region-batches.mjs";

const courses = JSON.parse(await fs.readFile(
  new URL("../config/global/courses.json", import.meta.url), "utf8"
));

test("creates eight deterministic batches covering all 80 regional representatives", () => {
  const manifest = buildRegionBatches(courses);
  assert.equal(manifest.totalRegions, 80);
  assert.equal(manifest.totalBatches, 8);
  assert.deepEqual(manifest.countryCounts, EXPECTED_COUNTRY_COUNTS);
  assert.deepEqual(manifest.batches.map(batch => batch.regionCount), Array(8).fill(10));
  const ids = manifest.batches.flatMap(batch => batch.regions.map(region => region.id));
  assert.equal(new Set(ids).size, 80);
  assert.equal(ids.length, 80);
});

test("batch generation is deterministic regardless of source catalog order", () => {
  const forward = buildRegionBatches(courses);
  const reversed = buildRegionBatches([...courses].reverse());
  assert.deepEqual(forward.batches, reversed.batches);
});

test("rejects incomplete regional representative coverage", () => {
  assert.throws(() => buildRegionBatches(courses.slice(1)), /Expected exactly 80/);
});

test("rejects invalid batch sizes", () => {
  assert.throws(() => buildRegionBatches(courses, 0), /positive integer/);
});
