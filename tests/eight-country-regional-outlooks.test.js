import test from "node:test";
import assert from "node:assert/strict";
import { buildEightCountryRegionalOutlooks } from "../assets/js/eight-country-regional-outlooks.js";

const distribution = { JP:37, KR:6, CN:7, VN:6, TH:7, MY:8, SG:1, ID:8 };
const today = "2026-11-28";
const history = [];
for (let offset = 16; offset < 90; offset++) {
  const d = new Date(today + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + offset);
  history.push({ date:d.toISOString().slice(0,10), rainFrequency:40, rainMean:2, highMean:25, lowMean:18, sampleDays:{rain:30,high:30,low:30} });
}
const seasonal = {
  weekly:{time:["2026-12-14","2026-12-21","2026-12-28","2027-01-04","2027-01-11"],precipitation_efi:[0,0,0,0,0]},
  monthly:{time:["2027-01-01","2027-02-01"],precipitation_anomaly:[0,0]}
};
function registry(overrides = {}) {
  const rows=[];
  for (const [countryCode,count] of Object.entries(distribution)) {
    for(let i=1;i<=count;i++) rows.push({
      countryCode,subregionId:countryCode+"-REG-"+String(i).padStart(2,"0"),
      today,seasonalPayload:seasonal,historicalDays:history,...(overrides[countryCode+"-"+i]||{})
    });
  }
  return rows;
}

test("builds exactly 80 regional outlooks and reports horizon coverage",()=>{
  const result=buildEightCountryRegionalOutlooks(registry());
  assert.equal(result.totalRegions,80);
  assert.deepEqual(result.countryCounts,distribution);
  assert.equal(result.summary.complete,80);
  assert.equal(result.summary.partial,0);
  assert.equal(result.summary.errors,0);
  assert.equal(result.horizon.D17_D45.expectedRegionDays,2320);
  assert.equal(result.horizon.D46_D90.expectedRegionDays,3600);
  assert.equal(result.horizon.D17_D45.coveragePct,100);
  assert.equal(result.horizon.D46_D90.coveragePct,100);
});

test("retains a region with missing seasonal coverage as partial instead of inventing values",()=>{
  const rows=registry();
  rows[0]={...rows[0],seasonalPayload:{weekly:{time:[]},monthly:{time:[]}}};
  const result=buildEightCountryRegionalOutlooks(rows);
  assert.equal(result.summary.partial,1);
  assert.equal(result.regions[0].status,"partial");
  assert.ok(result.regions[0].outlook.coverage.missingDays>0);
});

test("records invalid regional date as an error without aborting other regions",()=>{
  const rows=registry();
  rows[0]={...rows[0],today:"2026-02-30"};
  const result=buildEightCountryRegionalOutlooks(rows);
  assert.equal(result.summary.errors,1);
  assert.equal(result.regions[0].status,"error");
  assert.equal(result.regions[1].status,"complete");
});

test("rejects incomplete or duplicated region registries",()=>{
  assert.throws(()=>buildEightCountryRegionalOutlooks(registry().slice(0,79)),/exactly 80/);
  const duplicate=registry(); duplicate[1].subregionId=duplicate[0].subregionId;
  assert.throws(()=>buildEightCountryRegionalOutlooks(duplicate),/Duplicate/);
});

test("keeps all 80 regions when a seasonal source is unavailable and marks them partial",()=>{
  const rows=registry();
  rows.forEach(row=>{row.seasonalPayload=null;});
  const result=buildEightCountryRegionalOutlooks(rows);
  assert.equal(result.totalRegions,80);
  assert.equal(result.summary.errors,0);
  assert.equal(result.summary.partial,80);
  assert.equal(result.regions[0].status,"partial");
  assert.equal(result.horizon.D17_D45.coveragePct,0);
  assert.equal(result.horizon.D46_D90.coveragePct,0);
});
