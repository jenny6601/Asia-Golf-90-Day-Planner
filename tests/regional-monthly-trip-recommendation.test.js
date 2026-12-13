import test from "node:test";
import assert from "node:assert/strict";
import { recommendRegionalMonthlyTrips, recommendAllRegionalMonthlyTrips } from "../assets/js/regional-monthly-trip-recommendation.js";

const asOf = "2026-12-01";
const addDays = (date, n) => new Date(Date.parse(date + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
function makeRecords({ regionId = "JP-OKI-MAIN-NORTH", countryCode = "JP", count = 90, wet = 30, baseDate = asOf } = {}) {
  return Array.from({ length: count }, (_, index) => {
    const leadDay = index + 1;
    const dateLocal = addDays(baseDate, leadDay);
    return {
      geography: { countryCode, subregionId: regionId },
      dateLocal, leadDay,
      horizonBand: leadDay <= 16 ? "D01-D16" : leadDay <= 41 ? "D17-D41" : leadDay <= 45 ? "D42-D45-BRIDGE" : "D46-D90",
      weather: leadDay <= 16
        ? { rainProbabilityPct: wet, precipitationAmountEstimateMm: 1, temperatureMinEstimateC: 12 }
        : { wetDayFrequencyEstimatePct: wet, precipitationTendency: "接近正常", temperatureMinEstimateC: 12 },
      confidenceByVariable: { wetDayFrequency: leadDay <= 45 ? "low" : "very-low", temperature: "low" }
    };
  });
}

test("builds independent monthly Top 3 five-day windows for a single region", () => {
  const result = recommendRegionalMonthlyTrips({
    asOf, countryCode: "JP", regionId: "JP-OKI-MAIN-NORTH", records: makeRecords()
  });
  assert.equal(result.monthlyTop3["2026-12"].length, 3);
  assert.equal(result.monthlyTop3["2027-01"].length, 3);
  for (const [month, windows] of Object.entries(result.monthlyTop3)) {
    for (const window of windows) {
      assert.equal(window.golfDates.length, 3);
      assert.ok(window.golfDates.every(date => date.startsWith(month)));
      assert.equal((Date.parse(window.endDate) - Date.parse(window.startDate)) / 86400000, 4);
    }
  }
  assert.equal(result.policy.noCrossCountryRanking, true);
});

test("long-range wet-day frequency is a risk index, never a daily rain probability", () => {
  const records = makeRecords({ wet: 62 });
  const result = recommendRegionalMonthlyTrips({ asOf, countryCode: "JP", regionId: "JP-OKI-MAIN-NORTH", records });
  const day = result.dailyAssessment.find(x => x.date === addDays(asOf, 20));
  assert.equal(day.riskScore, 62);
  assert.match(day.riskBasis, /非單日降雨機率/);
  assert.equal(result.policy.longRangeWetDayFrequencyIsDailyRainProbability, false);
});

test("D42-D45 low-confidence windows receive a ranking penalty", () => {
  const records = makeRecords({ wet: 20 });
  const result = recommendRegionalMonthlyTrips({ asOf, countryCode: "JP", regionId: "JP-OKI-MAIN-NORTH", records });
  const d42 = result.dailyAssessment.find(x => x.leadDay === 42);
  assert.equal(d42.confidence, "low");
  assert.ok(d42.riskScore !== null);
});

test("Japan/Korea snowfall and zero-degree-or-colder temperatures in all eight countries disqualify golf days", () => {
  const records = makeRecords();
  const snow = records.find(x => x.leadDay === 5);
  snow.weather.weatherCode = 71;
  const cold = records.find(x => x.leadDay === 6);
  cold.weather.temperatureMinEstimateC = -0.5;
  const result = recommendRegionalMonthlyTrips({ asOf, countryCode: "JP", regionId: "JP-OKI-MAIN-NORTH", records });
  assert.equal(result.dailyAssessment.find(x => x.leadDay === 5).eligible, false);
  assert.match(result.dailyAssessment.find(x => x.leadDay === 5).reason, /降雪/);
  assert.equal(result.dailyAssessment.find(x => x.leadDay === 6).eligible, false);
  assert.match(result.dailyAssessment.find(x => x.leadDay === 6).reason, /0°C/);
  for (const countryCode of ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"]) {
    const coldRecords = makeRecords({ countryCode, regionId: countryCode + "-COLD-TEST" });
    coldRecords.find(x => x.leadDay === 6).weather.temperatureMinEstimateC = 0;
    const coldResult = recommendRegionalMonthlyTrips({ asOf, countryCode, regionId: countryCode + "-COLD-TEST", records: coldRecords });
    assert.equal(coldResult.dailyAssessment.find(x => x.leadDay === 6).eligible, false, countryCode + " 0°C");
  }
});

test("hard winter restrictions on either travel day disqualify the entire five-day trip window", () => {
  for (const countryCode of ["JP", "KR"]) {
    const records = makeRecords({ countryCode, regionId: countryCode + "-TRAVEL-SNOW" });
    records.find(x => x.leadDay === 1).weather.snowfallEstimateMm = 0.1;
    const result = recommendRegionalMonthlyTrips({ asOf, countryCode, regionId: countryCode + "-TRAVEL-SNOW", records });
    assert.equal(Object.values(result.monthlyTop3).flat().some(x => x.startDate === addDays(asOf, 1)), false);
    assert.equal(result.dailyAssessment.find(x => x.date === addDays(asOf, 1)).snowRestricted, true);
  }
  for (const countryCode of ["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"]) {
    const regionId = countryCode + "-TRAVEL-COLD";
    const records = makeRecords({ countryCode, regionId });
    records.find(x => x.leadDay === 5).weather.temperatureMinEstimateC = 0;
    const result = recommendRegionalMonthlyTrips({ asOf, countryCode, regionId, records });
    assert.equal(Object.values(result.monthlyTop3).flat().some(x => x.startDate === addDays(asOf, 1)), false, countryCode);
    assert.equal(result.dailyAssessment.find(x => x.date === addDays(asOf, 5)).coldRestricted, true, countryCode);
  }
});

test("snow forecasts disqualify Japan and Korea only", () => {
  for (const countryCode of ["JP", "KR"]) {
    const records = makeRecords({ countryCode, regionId: countryCode + "-SNOW-TEST" });
    records.find(x => x.leadDay === 5).weather.weatherCode = 71;
    const result = recommendRegionalMonthlyTrips({ asOf, countryCode, regionId: countryCode + "-SNOW-TEST", records });
    assert.equal(result.dailyAssessment.find(x => x.leadDay === 5).eligible, false, countryCode);
  }
  for (const countryCode of ["CN", "VN", "TH", "MY", "SG", "ID"]) {
    const records = makeRecords({ countryCode, regionId: countryCode + "-SNOW-TEST" });
    records.find(x => x.leadDay === 5).weather.weatherCode = 71;
    const result = recommendRegionalMonthlyTrips({ asOf, countryCode, regionId: countryCode + "-SNOW-TEST", records });
    assert.equal(result.dailyAssessment.find(x => x.leadDay === 5).eligible, true, countryCode);
  }
});

test("case-insensitive English snowfall tendency disqualifies Japan and Korea for the whole trip", () => {
  for (const countryCode of ["JP", "KR"]) {
    const regionId = countryCode + "-ENGLISH-SNOW";
    const records = makeRecords({ countryCode, regionId });
    records.find(x => x.leadDay === 1).weather.weatherTendency = "Snow, Partially cloudy";
    const result = recommendRegionalMonthlyTrips({ asOf, countryCode, regionId, records });
    assert.equal(result.dailyAssessment.find(x => x.leadDay === 1).snowRestricted, true, countryCode);
    assert.equal(Object.values(result.monthlyTop3).flat().some(x => x.startDate === addDays(asOf, 1)), false, countryCode);
  }
});

test("positive snowfall amount disqualifies Japan and Korea even without a snow weather code", () => {
  for (const countryCode of ["JP", "KR"]) {
    const records = makeRecords({ countryCode, regionId: countryCode + "-SNOW-AMOUNT" });
    const snowDay = records.find(x => x.leadDay === 5);
    snowDay.weather.snowfallEstimateMm = 0.1;
    const result = recommendRegionalMonthlyTrips({ asOf, countryCode, regionId: countryCode + "-SNOW-AMOUNT", records });
    assert.equal(result.dailyAssessment.find(x => x.leadDay === 5).eligible, false, countryCode);
    assert.match(result.dailyAssessment.find(x => x.leadDay === 5).reason, /降雪/);
  }
});

test("missing core-day evidence is not imputed or recommended", () => {
  const records = makeRecords();
  records.splice(records.findIndex(x => x.leadDay === 3), 1);
  const result = recommendRegionalMonthlyTrips({ asOf, countryCode: "TH", regionId: "TH-BANGKOK", records });
  assert.equal(result.monthlyTop3["2026-12"].some(x => x.golfDates.includes(addDays(asOf, 3))), false);
});

test("region filtering, duplicate dates, and invalid countries fail safely", () => {
  const records = [...makeRecords(), ...makeRecords({ regionId: "JP-OKI-MAIN-SOUTH", wet: 80 })];
  const result = recommendRegionalMonthlyTrips({ asOf, countryCode: "JP", regionId: "JP-OKI-MAIN-NORTH", records });
  assert.ok(result.monthlyTop3["2026-12"].every(x => x.regionId === "JP-OKI-MAIN-NORTH"));
  assert.throws(() => recommendRegionalMonthlyTrips({ asOf, countryCode: "US", regionId: "x", records }), /countryCode/);
  assert.throws(() => recommendRegionalMonthlyTrips({ asOf, countryCode: "JP", regionId: "JP-OKI-MAIN-NORTH", records: [...makeRecords(), makeRecords()[0]] }), /Duplicate regional date/);
});

test("batch adapter consumes forecast-engine regionPlans and excludes Yaeyama", () => {
  const records = makeRecords({ regionId: "JP-OKI-MAIN-NORTH" });
  const snapshot = { regionPlans: [
    { regionId: "JP-OKI-MAIN-NORTH", countryCode: "JP", plan: { records } },
    { regionId: "JP-OKI-YAEYAMA", countryCode: "JP", plan: { records: makeRecords({ regionId: "JP-OKI-YAEYAMA" }) } },
    { regionId: "TH-BANGKOK", countryCode: "TH", plan: { records: makeRecords({ regionId: "TH-BANGKOK", countryCode: "TH" }) } }
  ] };
  const result = recommendAllRegionalMonthlyTrips({ asOf, forecastSnapshot: snapshot });
  assert.equal(result.regionCount, 2);
  assert.deepEqual(result.results.map(x => x.regionId), ["JP-OKI-MAIN-NORTH", "TH-BANGKOK"]);
  assert.equal(result.policy.crossCountryAggregateRanking, false);
});

test("batch adapter uses each region's local reference date", () => {
  const localAsOf = "2026-12-02";
  const snapshot = { regionPlans: [{
    regionId: "JP-OKI-MAIN-NORTH", countryCode: "JP", localReferenceDate: localAsOf,
    records: makeRecords({ baseDate: localAsOf })
  }] };
  const result = recommendAllRegionalMonthlyTrips({ asOf, forecastSnapshot: snapshot });
  assert.equal(result.results[0].asOf, localAsOf);
  assert.equal(result.results[0].monthlyTop3["2026-12"][0].startDate >= localAsOf, true);
});

test("monthly list may include travel dates from the prior month when all golf dates are in the selected month", () => {
  const tripAsOf = "2026-12-30";
  const records = makeRecords({ baseDate: tripAsOf, wet: 20 });
  const result = recommendRegionalMonthlyTrips({
    asOf: tripAsOf, countryCode: "JP", regionId: "JP-OKI-MAIN-NORTH", records
  });
  const january = result.monthlyTop3["2027-01"];
  assert.ok(january.some(window =>
    window.startDate === "2026-12-31" &&
    window.golfDates.join(",") === "2027-01-01,2027-01-02,2027-01-03"
  ));
});

test("near-identical monthly conditions are grouped as equal-tier recommendations", () => {
  const referenceDate = "2026-11-15";
  const records = makeRecords({ wet: 34, baseDate: referenceDate });
  const result = recommendRegionalMonthlyTrips({
    asOf: referenceDate, countryCode: "JP", regionId: "JP-OKI-MAIN-NORTH", records
  });
  const windows = result.monthlyTop3["2027-01"];
  assert.equal(windows.length, 3);
  assert.ok(windows.every(window => window.recommendationTier === "同級推薦"));
  assert.ok(windows.every(window => window.rankingConfidence === "差異不明顯"));
  const anchorDays = windows.map(window => Number(window.golfDates[1].slice(8, 10)));
  assert.ok(anchorDays.some(day => day <= 10));
  assert.ok(anchorDays.some(day => day >= 11 && day <= 20));
  assert.ok(anchorDays.some(day => day >= 21));
  assert.ok(windows.every(window => window.scoreGapFromBest <= 3));
});

test("material score differences are not flattened into the same recommendation tier", () => {
  const records = makeRecords({ wet: 20 });
  for (const row of records) {
    if (row.leadDay >= 50 && row.leadDay <= 65) row.weather.wetDayFrequencyEstimatePct = 75;
  }
  const result = recommendRegionalMonthlyTrips({
    asOf, countryCode: "JP", regionId: "JP-OKI-MAIN-NORTH", records
  });
  const windows = result.monthlyTop3["2027-01"];
  assert.ok(windows.some(window => window.recommendationTier === "條件相對較弱"));
});

test("persistent dry patterns improve ranking over persistent wet patterns without changing daily rain probability", () => {
  const dry = makeRecords({ wet: 40 });
  const wet = makeRecords({ wet: 40 });
  for (const row of dry) if (row.leadDay >= 17) row.dailyWeatherPattern = {
    version: 2, wetnessClass: "below-seasonal-background",
    sequenceState: "persistent-drier-background", consecutiveDaysInPattern: 5,
    temperatureClass: "near-seasonal-background"
  };
  for (const row of wet) if (row.leadDay >= 17) row.dailyWeatherPattern = {
    version: 2, wetnessClass: "above-seasonal-background",
    sequenceState: "persistent-wetter-background", consecutiveDaysInPattern: 5,
    temperatureClass: "near-seasonal-background"
  };
  const dryResult = recommendRegionalMonthlyTrips({ asOf, countryCode: "JP", regionId: "JP-OKI-MAIN-NORTH", records: dry });
  const wetResult = recommendRegionalMonthlyTrips({ asOf, countryCode: "JP", regionId: "JP-OKI-MAIN-NORTH", records: wet });
  const dryDay = dryResult.dailyAssessment.find(day => day.leadDay === 20);
  assert.equal(dryDay.riskScore, 40);
  assert.equal(dryDay.pattern.sequenceState, "persistent-drier-background");
  const dryWindow = dryResult.monthlyTop3["2027-01"][0];
  const wetWindow = wetResult.monthlyTop3["2027-01"][0];
  assert.ok(dryWindow.rankingScore < wetWindow.rankingScore);
  assert.equal(dryWindow.patternSummary, "打球日連續偏乾");
  assert.equal(wetWindow.patternSummary, "打球日連續偏濕");
});

test("wet travel lead-in followed by three persistent dry golf days receives a transition advantage", () => {
  const records = makeRecords({ wet: 40 });
  // Keep only one five-day candidate with complete daily risk evidence.
  for (const row of records) {
    if (row.leadDay < 19 || row.leadDay > 23) {
      row.weather.rainProbabilityPct = null;
      row.weather.precipitationAmountEstimateMm = null;
      row.weather.wetDayFrequencyEstimatePct = null;
    }
    if (row.leadDay >= 17 && row.leadDay <= 19) row.dailyWeatherPattern = {
      version: 2, wetnessClass: "above-seasonal-background",
      sequenceState: "persistent-wetter-background", consecutiveDaysInPattern: 3
    };
    if (row.leadDay >= 20 && row.leadDay <= 22) row.dailyWeatherPattern = {
      version: 2, wetnessClass: "below-seasonal-background",
      sequenceState: "persistent-drier-background", consecutiveDaysInPattern: 3
    };
  }
  const result = recommendRegionalMonthlyTrips({ asOf, countryCode: "JP", regionId: "JP-OKI-MAIN-NORTH", records });
  const assessment = result.dailyAssessment.find(day => day.leadDay === 20);
  assert.equal(assessment.pattern.sequenceState, "persistent-drier-background");
  const window = result.monthlyTop3["2026-12"].find(candidate => candidate.startDate === addDays(asOf, 19));
  assert.ok(window);
  assert.equal(window.patternSummary, "前段偏濕、打球日連續偏乾");
  assert.equal(window.patternContribution, -6);
});

test("daily pattern ranking weight decreases with forecast horizon and requires V2", () => {
  const records = makeRecords({ wet: 40 });
  const attach = (leadDay, version = 2, sequenceState = "persistent-drier-background") => {
    const row = records.find(item => item.leadDay === leadDay);
    row.dailyWeatherPattern = {
      version, wetnessClass: "below-seasonal-background",
      sequenceState, consecutiveDaysInPattern: 5
    };
  };
  attach(20, 2);
  attach(44, 2);
  attach(60, 2);
  attach(65, 1);
  const result = recommendRegionalMonthlyTrips({
    asOf, countryCode: "JP", regionId: "JP-OKI-MAIN-NORTH", records
  });
  const assessment = leadDay => result.dailyAssessment.find(day => day.leadDay === leadDay);
  assert.equal(assessment(20).patternAdjustment, -4);
  assert.equal(assessment(44).patternAdjustment, -3);
  assert.equal(assessment(60).patternAdjustment, -2);
  assert.equal(assessment(65).pattern, null);
  assert.equal(assessment(65).patternAdjustment, 0);
  assert.deepEqual(result.policy.patternWeightsByHorizon, {
    "D17-D41": { persistentDry: -4, persistentWet: 4, wetLeadInThenDryGolf: -2 },
    "D42-D45-BRIDGE": { persistentDry: -3, persistentWet: 3, wetLeadInThenDryGolf: -1.5 },
    "D46-D90": { persistentDry: -2, persistentWet: 2, wetLeadInThenDryGolf: -1 }
  });
});

test("rejects five-day windows when either travel day has no forecast record", () => {
  for (const missingDate of [addDays(asOf, 1), addDays(asOf, 90)]) {
    const records = makeRecords().filter(row => row.dateLocal !== missingDate);
    const result = recommendRegionalMonthlyTrips({
      asOf, countryCode: "JP", regionId: "JP-OKI-MAIN-NORTH", records
    });
    const windows = Object.values(result.monthlyTop3).flat();
    assert.equal(windows.some(window => window.startDate <= missingDate && missingDate <= window.endDate), false, missingDate);
  }
});

test("does not recommend a five-day trip extending beyond the available D90 forecast horizon", () => {
  const records = makeRecords({ count: 89 });
  const result = recommendRegionalMonthlyTrips({
    asOf, countryCode: "JP", regionId: "JP-OKI-MAIN-NORTH", records
  });
  const windows = Object.values(result.monthlyTop3).flat();
  assert.ok(windows.length > 0);
  assert.ok(windows.every(window => window.endDate <= addDays(asOf, 89)));
});

test("hourly snowfall in Japan and Korea disqualifies the full five-day trip window", () => {
  for (const countryCode of ["JP", "KR"]) {
    const regionId = countryCode + "-HOURLY-SNOW";
    const travelSnowRecords = makeRecords({ countryCode, regionId });
    travelSnowRecords.find(x => x.leadDay === 1).weather.playWindow = {
      hourly: [{ provider: "visualCrossing", time: "2026-12-02T09:00:00", conditions: "Snow, Partially cloudy", icon: "snow" }]
    };
    const travelSnowResult = recommendRegionalMonthlyTrips({
      asOf, countryCode, regionId, records: travelSnowRecords
    });
    assert.equal(travelSnowResult.dailyAssessment.find(x => x.leadDay === 1).snowRestricted, true, countryCode + " travel day");
    assert.equal(Object.values(travelSnowResult.monthlyTop3).flat().some(x => x.startDate === addDays(asOf, 1)), false, countryCode + " travel-day window");

    const golfSnowRecords = makeRecords({ countryCode, regionId });
    golfSnowRecords.find(x => x.leadDay === 5).weather.playWindow = {
      hourly: [{ provider: "foreca", time: "2026-12-06T09:00+09:00", conditions: "Light snow", icon: "d300" }]
    };
    const golfSnowResult = recommendRegionalMonthlyTrips({
      asOf, countryCode, regionId, records: golfSnowRecords
    });
    assert.equal(golfSnowResult.dailyAssessment.find(x => x.leadDay === 5).snowRestricted, true, countryCode + " golf day");
    assert.equal(Object.values(golfSnowResult.monthlyTop3).flat().some(x => x.startDate === addDays(asOf, 3)), false, countryCode + " golf-day window");
  }

  const regionId = "CN-HOURLY-SNOW-CONTROL";
  const records = makeRecords({ countryCode: "CN", regionId });
  records.find(x => x.leadDay === 5).weather.playWindow = {
    hourly: [{ provider: "visualCrossing", time: "2026-12-06T09:00:00", conditions: "Snow", icon: "snow" }]
  };
  const result = recommendRegionalMonthlyTrips({ asOf, countryCode: "CN", regionId, records });
  assert.equal(result.dailyAssessment.find(x => x.leadDay === 5).snowRestricted, false);
});
