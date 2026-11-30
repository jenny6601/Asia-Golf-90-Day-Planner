import test from "node:test";
import assert from "node:assert/strict";
import {auditMultiSourceSnapshots} from "../scripts/audit-multi-source-hourly-coverage.mjs";

test("multi-source coverage audit reads the regional forecast snapshot set",async()=>{
 const report=await auditMultiSourceSnapshots();
 assert.ok(report.snapshotCount>=80, "expected at least 80 regional snapshot files");
 assert.equal(report.readErrors.length,0,"all snapshot JSON files should parse");
 assert.ok(report.countries.JP,"Japan snapshots should be included");
 assert.ok(report.countries.KR,"Korea snapshots should be included");
 assert.ok(report.countries.VN,"Vietnam snapshots should be included");
});

test("all five Okinawa subregions have VC and Foreca snapshot records",async()=>{
 const report=await auditMultiSourceSnapshots();
 const okinawa=report.regions.filter(x=>String(x.region).startsWith("JP-OKI-"));
 assert.equal(okinawa.length,5);
 for(const row of okinawa){
  assert.ok(row.hasVC, row.courseId+" missing Visual Crossing");
  assert.ok(row.hasForeca, row.courseId+" missing Foreca");
 }
});

test("coverage report preserves provider-specific hourly and daily row counts",async()=>{
 const report=await auditMultiSourceSnapshots();
 const row=report.regions.find(x=>x.courseId==="vn-vn-north-01");
 assert.ok(row);
 assert.ok(row.vc.hourlyRows>0);
 assert.ok(row.foreca.threeHourlyRows>0);
 assert.ok(row.vc.dailyRows>0);
 assert.ok(row.foreca.dailyRows>0);
});
