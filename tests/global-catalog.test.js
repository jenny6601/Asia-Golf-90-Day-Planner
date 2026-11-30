import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

const root = new URL("../config/global/", import.meta.url);
const countries = JSON.parse(await fs.readFile(new URL("countries.json", root), "utf8"));
const courses = JSON.parse(await fs.readFile(new URL("courses.json", root), "utf8"));
const regions = JSON.parse(await fs.readFile(new URL("weather-subregions.json", root), "utf8"));
const providerConfig = JSON.parse(await fs.readFile(new URL("providers.json", root), "utf8"));

test("shared country registry enables all eight markets", () => {
  assert.deepEqual(countries.map(x => x.code), ["JP","KR","CN","VN","TH","MY","SG","ID"]);
  assert.ok(countries.every(x => x.enabled === true && x.timezonePolicy === "per-region"));
});

test("shared subregion catalogue contains exactly 80 regions across eight countries", () => {
  assert.equal(regions.countries.length, 8);
  assert.equal(regions.countries.reduce((n, country) => n + country.subregions.length, 0), 80);
  assert.ok(regions.countries.every(country => country.subregions.every(region =>
    Number.isFinite(region.candidateCoordinates?.latitude) &&
    Number.isFinite(region.candidateCoordinates?.longitude) &&
    typeof region.candidateCoordinates?.timezone === "string"
  )));
});

test("legacy single-country pilot course catalogue is retired", () => {
  assert.deepEqual(courses, []);
});

test("provider policy retains the shared Open-Meteo, Visual Crossing and Foreca pipeline", () => {
  assert.equal(providerConfig.preliminaryMinimumCompleteProviders, 2);
  assert.deepEqual(providerConfig.strictComparisonProviders, ["openMeteo","visualCrossing","foreca"]);
  assert.equal(providerConfig.dateDecision.nights, 4);
  assert.equal(providerConfig.dateDecision.rounds, 3);
});
