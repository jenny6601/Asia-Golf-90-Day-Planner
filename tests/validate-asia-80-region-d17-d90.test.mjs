import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const script = new URL("../scripts/validate_asia_80_region_d17_d90.mjs", import.meta.url);
const counts = { JP:37, KR:6, CN:7, VN:6, TH:7, MY:8, SG:1, ID:8 };

function makeRegion(countryCode, index, omitFinalWeeklySignal = false) {
  const periods = [
    [17,22,"weekly"],[23,29,"weekly"],[30,36,"weekly"],[37,43,"weekly"],
    [44,45,"weekly"],[46,64,"monthly"],[65,90,"monthly"]
  ].map(([leadStart,leadEnd,periodType]) => ({
    leadStart,leadEnd,periodType,
    horizon:periodType === "weekly" ? "D17-D45" : "D46-D90",
    historical:{rainFrequencyPct:30,meanDailyRainMm:2,highMeanC:20,lowMeanC:10},
    seasonal: omitFinalWeeklySignal && leadStart === 44
      ? {precipitationAnomaly:null,temperatureAnomaly:null}
      : {precipitationAnomaly:1,temperatureAnomaly:0.5}
  }));
  return {countryCode,subregionId:countryCode+"-"+index,status:"complete",outlook:{periods}};
}

test("reports seasonal signal gaps separately from historical coverage", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"asia-d17-d90-"));
  const input = path.join(dir,"input.json");
  const output = path.join(dir,"report.json");
  const regions = [];
  for (const [country,count] of Object.entries(counts)) {
    for (let i=0;i<count;i++) regions.push(makeRegion(country,i,country==="JP" && i===0));
  }
  await fs.writeFile(input,JSON.stringify({regions}));
  const run = spawnSync(process.execPath,[script.pathname,input,output],{encoding:"utf8"});
  assert.equal(run.status,0,run.stderr);
  const report = JSON.parse(await fs.readFile(output,"utf8"));
  assert.equal(report.overallStatus,"PARTIAL_SEASONAL_SIGNAL");
  assert.equal(report.actualRegions,80);
  assert.equal(report.horizons.D17_D45.expectedRegionDays,2320);
  assert.equal(report.horizons.D17_D45.historicalCoveragePct,100);
  assert.equal(report.horizons.D17_D45.seasonalSignalRegionDays,2318);
  assert.equal(report.horizons.D17_D45.missingSeasonalSignalRegionDays,2);
  assert.equal(report.horizons.D46_D90.seasonalSignalCoveragePct,100);
  await fs.rm(dir,{recursive:true,force:true});
});

test("fails structural country-count errors", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"asia-d17-d90-"));
  const input = path.join(dir,"input.json");
  const output = path.join(dir,"report.json");
  const regions = [];
  for (const [country,count] of Object.entries(counts)) {
    for (let i=0;i<count;i++) regions.push(makeRegion(country,i));
  }
  regions[0].countryCode = "KR";
  await fs.writeFile(input,JSON.stringify({regions}));
  const run = spawnSync(process.execPath,[script.pathname,input,output],{encoding:"utf8"});
  assert.equal(run.status,1);
  const report = JSON.parse(await fs.readFile(output,"utf8"));
  assert.equal(report.overallStatus,"STRUCTURAL_ERROR");
  assert.ok(report.structuralErrors.some(error=>error.includes("JP expected 37")));
  await fs.rm(dir,{recursive:true,force:true});
});
