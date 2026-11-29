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
