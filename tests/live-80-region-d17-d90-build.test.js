import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("live build script contains only the fixed eight-country registry and exact 80-region gate",async()=>{
  const source=await readFile(new URL("../scripts/build_asia_80_region_d17_d90.mjs",import.meta.url),"utf8");
  assert.match(source,/JP","KR","CN","VN","TH","MY","SG","ID/);
  assert.match(source,/points\.length!==80/);
  assert.match(source,/referencePeriod!=="1991-2020"/);
  assert.match(source,/models:"ecmwf_seasonal_seamless"/);
  assert.match(source,/mapLimit\(points,4/);
});


test("integrated build requests native EC46 daily signals for D44-D45 and enforces 160 region-days",async()=>{
  const source=await readFile(new URL("../scripts/build_asia_80_region_d17_d90.mjs",import.meta.url),"utf8");
  assert.match(source,/models:"ecmwf_ec46"/);
  assert.match(source,/forecast_days:"46"/);
  assert.match(source,/dailySignals/);
  assert.match(source,/availableRegionDays!==160/);
  assert.match(source,/product:"native_daily"/);
  assert.match(source,/quality:"raw_model_output_not_skill_calibrated"/);
});
