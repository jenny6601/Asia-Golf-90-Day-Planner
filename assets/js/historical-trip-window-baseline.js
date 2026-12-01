const finite = value => typeof value === "number" && Number.isFinite(value);
const monthKey = date => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)
  ? date.slice(0, 7) : null;

/**
 * Historical five-day golf-trip baseline:
 * day 1 arrival, days 2-4 golf, day 5 return.
 * Monthly attribution requires all three golf dates to be in the same month.
 * Rain-only categories are descriptive; sub-zero golf days are separately
 * flagged as not playable under the Japan/Korea product rule.
 */
export function buildHistoricalTripWindowBaseline(archive, {
  wetDayThresholdMm = 1,
  freezeThresholdC = 0
} = {}) {
  const daily = archive?.daily;
  const fields = ["time", "precipitationMm", "temperatureMinC", "temperatureMaxC"];
  if (!daily || fields.some(key => !Array.isArray(daily[key]))) {
    throw new TypeError("archive must contain chronological daily weather arrays");
  }
  const length = daily.time.length;
  if (fields.some(key => daily[key].length !== length)) {
    throw new Error("daily weather arrays must have matching lengths");
  }
  if (!(finite(wetDayThresholdMm) && wetDayThresholdMm >= 0 && finite(freezeThresholdC))) {
    throw new RangeError("invalid trip-window thresholds");
  }
  const monthly = new Map();
  let skippedCrossMonth = 0;
  let invalidWindows = 0;
  let totalFiveDayWindows = 0;

  for (let start = 0; start + 4 < length; start++) {
    totalFiveDayWindows++;
    const golfIndices = [start + 1, start + 2, start + 3];
    const golfDates = golfIndices.map(i => daily.time[i]);
    const month = monthKey(golfDates[0]);
    if (!month || golfDates.some(date => monthKey(date) !== month)) {
      skippedCrossMonth++;
      continue;
    }
    const values = golfIndices.map(i => ({
      date: daily.time[i],
      rainMm: daily.precipitationMm[i],
      minC: daily.temperatureMinC[i],
      maxC: daily.temperatureMaxC[i]
    }));
    if (values.some(row => !monthKey(row.date) || !finite(row.rainMm) ||
      row.rainMm < 0 || !finite(row.minC) || !finite(row.maxC) || row.minC > row.maxC)) {
      invalidWindows++;
      continue;
    }
    const item = monthly.get(month) ?? {
      month,
      candidateWindows: 0,
      dryThreeDayWindows: 0,
      mixedRainWindows: 0,
      wetThreeDayWindows: 0,
      freezeAffectedWindows: 0,
      playableDryWindows: 0,
      playableMixedWindows: 0,
      playableWetWindows: 0,
      totalGolfDays: 0,
      wetGolfDays: 0,
      freezeGolfDays: 0,
      rainfallTotalsMm: [],
      examples: []
    };
    item.candidateWindows++;
    item.totalGolfDays += 3;
    const wetDays = values.filter(row => row.rainMm >= wetDayThresholdMm).length;
    const freezeDays = values.filter(row => row.minC < freezeThresholdC).length;
    const totalRain = values.reduce((sum, row) => sum + row.rainMm, 0);
    item.wetGolfDays += wetDays;
    item.freezeGolfDays += freezeDays;
    item.rainfallTotalsMm.push(totalRain);
    if (freezeDays > 0) {
      item.freezeAffectedWindows++;
    } else if (wetDays === 0) {
      item.dryThreeDayWindows++;
      item.playableDryWindows++;
    } else if (wetDays === 3) {
      item.wetThreeDayWindows++;
      item.playableWetWindows++;
    } else {
      item.mixedRainWindows++;
      item.playableMixedWindows++;
    }
    if (item.examples.length < 3) item.examples.push({
      arrivalDate: daily.time[start],
      golfDates,
      returnDate: daily.time[start + 4],
      golfRainMm: values.map(row => row.rainMm),
      golfMinimumTemperatureC: values.map(row => row.minC),
      category: freezeDays > 0 ? "freeze-affected" : wetDays === 0 ? "dry" : wetDays === 3 ? "wet" : "mixed"
    });
    monthly.set(month, item);
  }

  const months = [...monthly.values()].sort((a, b) => a.month.localeCompare(b.month)).map(item => {
    const n = item.candidateWindows;
    const sum = key => item[key];
    const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
    const sortedRain = [...item.rainfallTotalsMm].sort((a, b) => a - b);
    const medianRain = sortedRain.length
      ? sortedRain[Math.floor((sortedRain.length - 1) / 2)] : null;
    return {
      regionMonth: item.month,
      candidateWindows: n,
      dryThreeDayWindows: sum("dryThreeDayWindows"),
      mixedRainWindows: sum("mixedRainWindows"),
      wetThreeDayWindows: sum("wetThreeDayWindows"),
      freezeAffectedWindows: sum("freezeAffectedWindows"),
      playableDryWindowPct: n ? Number((item.playableDryWindows / n * 100).toFixed(2)) : null,
      playableMixedWindowPct: n ? Number((item.playableMixedWindows / n * 100).toFixed(2)) : null,
      playableWetWindowPct: n ? Number((item.playableWetWindows / n * 100).toFixed(2)) : null,
      freezeAffectedWindowPct: n ? Number((item.freezeAffectedWindows / n * 100).toFixed(2)) : null,
      wetGolfDayPct: item.totalGolfDays ? Number((item.wetGolfDays / item.totalGolfDays * 100).toFixed(2)) : null,
      freezeGolfDayCount: item.freezeGolfDays,
      meanThreeDayRainfallMm: Number(mean(item.rainfallTotalsMm).toFixed(2)),
      medianThreeDayRainfallMm: medianRain === null ? null : Number(medianRain.toFixed(2)),
      examples: item.examples
    };
  });
  return {
    schemaVersion: 1,
    regionId: archive.regionId,
    countryCode: archive.countryCode,
    source: archive.source,
    method: {
      tripShape: "5-days-4-nights",
      golfDays: "trip-days-2-to-4",
      monthlyAttribution: "all-three-golf-days-must-fall-within-same-calendar-month",
      wetDayThresholdMm,
      freezeRule: "any-golf-day-minimum-temperature-below-0C-is-not-playable",
      snowDataAvailable: false,
      caveat: "ERA5 historical reanalysis is a descriptive climate baseline, not an independent observation or forecast-skill verification."
    },
    coverage: {
      dailyRecords: length,
      totalFiveDayWindows,
      monthlyWindows: months.reduce((sum, row) => sum + row.candidateWindows, 0),
      skippedCrossMonthWindows: skippedCrossMonth,
      invalidWindows
    },
    months
  };
}
