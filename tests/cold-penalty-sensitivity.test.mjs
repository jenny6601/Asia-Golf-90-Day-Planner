import test from "node:test";
import assert from "node:assert/strict";
import { buildColdPenaltySensitivity } from "../scripts/audit_asia_80_region_cold_penalty_sensitivity.mjs";

test("requires complete 80-region source before sensitivity analysis",()=>{
  assert.throws(()=>buildColdPenaltySensitivity({expectedRegions:79,successfulRegions:79,failedRegions:0,regions:[]}),/complete 80-region/);
});
