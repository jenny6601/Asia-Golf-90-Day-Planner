import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const policy = JSON.parse(fs.readFileSync(new URL("../config/global/phase1-multisource-source-policy.json", import.meta.url), "utf8"));

test("Phase 1 remains limited to the eight countries and 80 regional points", () => {
  assert.deepEqual(policy.scope.countries, ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"]);
  assert.equal(policy.scope.subregions, 80);
  assert.equal(policy.scope.representativePointsPerSubregion, 1);
  assert.equal(policy.scope.okinawaIsSeparate, true);
});

test("ERA5 is the station-independent 1991-2020 historical baseline", () => {
  assert.equal(policy.historicalBaseline.sourceId, "ERA5_DAILY_NORMALS_1991_2020");
  assert.equal(policy.historicalBaseline.referencePeriod, "1991-2020");
  assert.equal(policy.historicalBaseline.stationDependency, false);
});

test("VC and Foreca are restricted to their native short-range horizons", () => {
  const d1 = policy.horizons.find(x => x.id === "D01_D07");
  const d8 = policy.horizons.find(x => x.id === "D08_D14");
  const d15 = policy.horizons.find(x => x.id === "D15_D16");
  assert.equal(d1.vcMaxLeadDays, 15);
  assert.equal(d1.forecaHourlyMaxLeadDays, 7);
  assert.equal(d1.forecaDailyMaxLeadDays, 14);
  assert.ok(d8.comparison.includes("Visual Crossing Timeline API"));
  assert.ok(d15.comparison.includes("Visual Crossing Timeline API"));
  assert.ok(!d15.comparison.includes("Foreca Point Forecast API"));
});

test("EC46 and SEAS5 own the long-range horizon; VC and Foreca are excluded", () => {
  const d17 = policy.horizons.find(x => x.id === "D17_D45");
  const d46 = policy.horizons.find(x => x.id === "D46_D90");
  assert.match(d17.primary, /ECMWF EC46 weekly/);
  assert.match(d46.primary, /ECMWF SEAS5 monthly/);
  assert.deepEqual(d17.comparison, []);
  assert.deepEqual(d46.comparison, []);
});

test("live seasonal coverage is reported as availability, not forecast skill", () => {
  const source = policy.providers.find(x => x.sourceId === "OPEN_METEO_SEASONAL_ECMWF_SEAMLESS");
  assert.equal(source.latestAudit.regions, 80);
  assert.equal(source.latestAudit.successfulRequests, 80);
  assert.equal(source.latestAudit.failedRequests, 0);
  assert.equal(source.latestAudit.weeklyWindowCoveragePerRegion, 0.8);
  assert.equal(source.latestAudit.monthlyWindowCoveragePerRegion, 1);
  assert.match(source.qualification, /not forecast skill/);
});

test("Foreca raw data cannot be publicly redistributed before licence clearance", () => {
  const source = policy.providers.find(x => x.sourceId === "FORECA");
  assert.match(source.credentialPolicy, /private workflow artifact/);
  assert.ok(policy.activationGates.some(x => /Foreca redistribution\/licence conditions are cleared/.test(x)));
});

test("UI, existing short-range behaviour and production deployment remain protected", () => {
  assert.equal(policy.scope.appUiChangesAllowed, false);
  assert.equal(policy.scope.appInteractionChangesAllowed, false);
  assert.equal(policy.scope.productionDeploymentAllowed, false);
  assert.ok(policy.activationGates.some(x => /D01-D16 display remain unchanged/.test(x)));
});

test("partial provider records are complementary and never zero-filled", () => {
  const rule = policy.fusionPolicy.sourceCompletenessPolicy;
  assert.equal(rule.mode, "per-region-per-valid-time-per-field-complement");
  assert.match(rule.principle, /No individual provider is required/);
  assert.match(rule.missingValues, /never zero-fill/);
  assert.match(rule.safety, /hard safety exclusions/);
  for (const sourceId of ["WEATHERAPI", "OPENWEATHER", "XWEATHER", "WORLD_WEATHER_ONLINE"]) {
    assert.equal(policy.providers.find(x => x.sourceId === sourceId).status, "private-collector-implemented-live-run-pending");
  }
});

test("gap filling is fallback-only and preserves rainfall accumulation semantics", () => {
  const rule = policy.fusionPolicy.gapFillPolicy;
  assert.equal(rule.mode, "fallback-only-not-weighted-average");
  assert.equal(rule.primary, "OPEN_METEO");
  assert.deepEqual(rule.fallbackOrder, ["VISUAL_CROSSING", "FORECA", "WEATHERAPI", "OPENWEATHER", "XWEATHER", "WORLD_WEATHER_ONLINE"]);
  assert.match(rule.rainfallAmount, /accumulation periods/);
  assert.match(rule.noSkillClaim, /does not prove/);
});
