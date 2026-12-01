import test from "node:test";
import assert from "node:assert/strict";
import { auditMonthlySpatialPlausibility, monthlyQualityLimits } from "../assets/js/seasonal-monthly-quality.js";

const make = (id, lat, lon, temp, precip, countryCode = "JP") => ({
  id, countryCode, coordinates: { latitude: lat, longitude: lon },
  months: [{ month: "2027-01", status: "available", temperature: { value: temp, unit: "°C" },
    precipitation: { value: precip, unit: "mm" },
    provenance: { source: "Open-Meteo Seasonal Forecast API", sourceVersion: "ecmwf_seas5" } }]
});

test("normal nearby regions are not flagged", () => {
  const rows = [
    make("a", 35, 139, 1.2, 12), make("b", 35.1, 139.1, 1.3, 14),
    make("c", 34.9, 139.05, 1.1, 10), make("d", 35.05, 139.02, 1.25, 13)
  ];
  const result = auditMonthlySpatialPlausibility(rows, "2027-01");
  assert.ok(result.every(row => row.disposition === "no-anomaly-flag"));
});

test("large absolute anomalies are flagged for review but values are preserved", () => {
  const rows = [
    make("a", 35, 139, 6.2, 350), make("b", 35.1, 139.1, 1.3, 14),
    make("c", 34.9, 139.05, 1.1, 10), make("d", 35.05, 139.02, 1.25, 13)
  ];
  const result = auditMonthlySpatialPlausibility(rows, "2027-01");
  assert.ok(result[0].flags.includes("temperature-anomaly-absolute-range"));
  assert.ok(result[0].flags.includes("precipitation-anomaly-absolute-range"));
  assert.equal(result[0].values.temperature, 6.2);
  assert.equal(result[0].values.precipitation, 350);
  assert.equal(result[0].disposition, "review-required");
});

test("local spatial outlier is identified without changing raw signal", () => {
  const rows = [
    make("a", 35, 139, 1.2, 12), make("b", 35.1, 139.1, 1.3, 14),
    make("c", 34.9, 139.05, 1.1, 10), make("d", 35.05, 139.02, 4.5, 13)
  ];
  const result = auditMonthlySpatialPlausibility(rows, "2027-01");
  assert.ok(result[3].flags.includes("temperature-neighbor-outlier"));
  assert.equal(result[3].values.temperature, 4.5);
});

test("missing or unrecognized units are not interpreted as numeric evidence", () => {
  const rows = [make("a", 35, 139, 1.2, 12), make("b", 35.1, 139.1, 1.3, 14)];
  rows[0].months[0].precipitation.unit = "inch";
  const result = auditMonthlySpatialPlausibility(rows, "2027-01");
  assert.ok(result[0].flags.includes("precipitation-missing-or-unit-invalid"));
  assert.equal(result[0].values.precipitation, null);
});

test("regions in other countries are never used as local neighbors", () => {
  const rows = [
    make("a", 35, 139, 1.2, 12, "JP"), make("b", 35.1, 139.1, 1.3, 14, "JP"),
    make("x", 35.05, 139.02, 10, 500, "KR")
  ];
  const result = auditMonthlySpatialPlausibility(rows, "2027-01");
  assert.equal(result[0].spatial.temperature.neighborCount, 1);
  assert.equal(result[2].spatial.temperature.neighborCount, 0);
});

test("invalid month is rejected and thresholds are explicit", () => {
  assert.throws(() => auditMonthlySpatialPlausibility([make("a", 35, 139, 1, 1)], "2027-13"));
  assert.equal(monthlyQualityLimits().temperatureAnomalyAbsC, 5);
  assert.equal(monthlyQualityLimits().precipitationAnomalyAbsMm, 200);\n  const extreme = auditMonthlySpatialPlausibility([\n    make("x", 0, 0, 1, -211.5), make("y", 0.1, 0.1, 1, 2), make("z", -0.1, 0.05, 1, 3)\n  ], "2027-01");\n  assert.ok(extreme[0].flags.includes("precipitation-anomaly-absolute-range"));
});
