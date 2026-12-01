/**
 * Signal-conditioned analog daily sequence engine.
 *
 * Input: multi-year daily regional weather records (one row per local date)
 * with precipitationMm, wetDay, temperatureMinC and temperatureMaxC.
 * The engine selects whole 7-day historical sequences that resemble the
 * current broad EC46/SEAS5 anomaly signal. Whole sequences are weighted,
 * preserving observed wet/dry persistence instead of assigning each day
 * independently.
 *
 * Outputs are uncalibrated analog estimates, never deterministic forecasts.
 * No ERA5-Land, SEAS5 hindcast, station fetch, or synthetic historical rows.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const dayKey = date => date.slice(5, 10);
const addDays = (date, n) => {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const weightedQuantile = (items, valueKey, q) => {
  const valid = items.filter(item => finite(item.row[valueKey]) && finite(item.weight))
    .sort((a, b) => a.row[valueKey] - b.row[valueKey]);
  if (!valid.length) return null;
  const total = valid.reduce((sum, item) => sum + item.weight, 0);
  let cumulative = 0;
  for (const item of valid) {
    cumulative += item.weight;
    if (cumulative >= total * q) return item.row[valueKey];
  }
  return valid[valid.length - 1].row[valueKey];
};

function normalizeHistory(records) {
  const byDate = new Map();
  let sourceRows = Array.isArray(records) ? records : [];
  if (!Array.isArray(records) && records?.daily &&
      Array.isArray(records.daily.time) &&
      Array.isArray(records.daily.precipitationMm) &&
      Array.isArray(records.daily.temperatureMinC) &&
      Array.isArray(records.daily.temperatureMaxC)) {
    sourceRows = records.daily.time.map((date, index) => ({
      date,
      precipitationMm: records.daily.precipitationMm[index],
      temperatureMinC: records.daily.temperatureMinC[index],
      temperatureMaxC: records.daily.temperatureMaxC[index]
    }));
  }
  for (const row of sourceRows) {
    if (!row || typeof row.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
    if (!finite(row.precipitationMm) || !finite(row.temperatureMinC) || !finite(row.temperatureMaxC)) continue;
    byDate.set(row.date, {
      date: row.date,
      year: Number(row.date.slice(0, 4)),
      dayKey: dayKey(row.date),
      precipitationMm: Math.max(0, row.precipitationMm),
      wetDay: typeof row.wetDay === "boolean" ? row.wetDay : row.precipitationMm >= 1,
      temperatureMidpointC: (row.temperatureMinC + row.temperatureMaxC) / 2,
      temperatureMinC: row.temperatureMinC,
      temperatureMaxC: row.temperatureMaxC
    });
  }
  const rows = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  const normals = new Map();
  for (const row of rows) {
    const item = normals.get(row.dayKey) ?? { temp: [], wet: [] };
    item.temp.push(row.temperatureMidpointC);
    item.wet.push(row.wetDay ? 1 : 0);
    normals.set(row.dayKey, item);
  }
  const baseline = new Map([...normals].map(([key, item]) => [key, {
    temp: mean(item.temp),
    wetPct: mean(item.wet) * 100
  }]));
  return { byDate: new Map(rows.map(row => [row.date, row])), rows, baseline };
}

function signalForBlock(block) {
  const candidates = block.map(row => row.evidence?.weeklySignal ??
    row.evidence?.monthlySignal ?? row.evidence?.bridgeSignal).filter(Boolean);
  const temps = candidates.map(row => row.temperatureAnomalyC).filter(finite);
  const wet = candidates.map(row => row.wetDayFrequencyAnomalyPp).filter(finite);
  return {
    temperatureAnomalyC: mean(temps),
    wetDayFrequencyAnomalyPp: mean(wet)
  };
}

function scoreCandidate(candidate, target) {
  let score = 0;
  let dimensions = 0;
  if (finite(target.temperatureAnomalyC)) {
    score += ((candidate.temperatureAnomalyC - target.temperatureAnomalyC) / 2.5) ** 2;
    dimensions++;
  }
  if (finite(target.wetDayFrequencyAnomalyPp)) {
    score += ((candidate.wetDayFrequencyAnomalyPp - target.wetDayFrequencyAnomalyPp) / 20) ** 2;
    dimensions++;
  }
  return dimensions ? score / dimensions : null;
}

/**
 * Annotate chronological D17-D90 forecast records with analog-derived daily
 * risk summaries. The source historical sequence must be region-specific.
 */
export function applyAnalogDailySequence(records = [], historicalDailyRecords = [], {
  blockLength = 7,
  maxAnalogSequences = 12,
  minimumAnalogYears = 5
} = {}) {
  if (!Array.isArray(records)) throw new TypeError("records must be an array");
  const archiveShape = historicalDailyRecords && typeof historicalDailyRecords === "object" &&
    historicalDailyRecords.daily && Array.isArray(historicalDailyRecords.daily.time);
  if (!Array.isArray(historicalDailyRecords) && !archiveShape) {
    throw new TypeError("historicalDailyRecords must be an array or a validated regional daily archive");
  }
  if (!Number.isInteger(blockLength) || blockLength < 3 || blockLength > 14) throw new RangeError("blockLength must be 3..14");
  const history = normalizeHistory(historicalDailyRecords);
  if (!history.rows.length) return records.map(row => ({
    ...row, dailyWeatherPattern: row.dailyWeatherPattern ? {
      ...row.dailyWeatherPattern, analogSequenceUsed: false,
      analogSequenceStatus: "no-historical-daily-sequence-data"
    } : null
  }));

  const output = records.map(row => ({ ...row }));
  const eligible = output.filter(row => Number.isInteger(row.leadDay) && row.leadDay >= 17 && row.leadDay <= 90);
  let cursor = 0;
  while (cursor < eligible.length) {
    const first = eligible[cursor];
    const band = first.horizonBand;
    const block = [first];
    let next = cursor + 1;
    while (next < eligible.length && block.length < blockLength &&
      eligible[next].horizonBand === band &&
      eligible[next].leadDay === block[block.length - 1].leadDay + 1) {
      block.push(eligible[next++]);
    }
    cursor = next;
    if (block.length < 3) continue;
    const target = signalForBlock(block);
    if (!finite(target.temperatureAnomalyC) && !finite(target.wetDayFrequencyAnomalyPp)) continue;

    const startDate = block[0].dateLocal;
    const years = [...new Set(history.rows.map(row => row.year))];
    const candidates = [];
    for (const year of years) {
      const mmdd = dayKey(startDate);
      const start = `${year}-${mmdd}`;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !history.byDate.has(start)) continue;
      const sequence = Array.from({ length: block.length }, (_, index) => history.byDate.get(addDays(start, index)));
      if (sequence.some(row => !row)) continue;
      const tempAnomalies = sequence.map(row => row.temperatureMidpointC - (history.baseline.get(row.dayKey)?.temp ?? row.temperatureMidpointC));
      const wetAnomalies = sequence.map(row => (row.wetDay ? 100 : 0) - (history.baseline.get(row.dayKey)?.wetPct ?? 0));
      const candidate = {
        year, sequence,
        temperatureAnomalyC: mean(tempAnomalies),
        wetDayFrequencyAnomalyPp: mean(wetAnomalies)
      };
      const distance = scoreCandidate(candidate, target);
      if (finite(distance)) candidates.push({ ...candidate, distance });
    }
    candidates.sort((a, b) => a.distance - b.distance);
    const selected = candidates.slice(0, maxAnalogSequences);
    if (selected.length < minimumAnalogYears) {
      for (const row of block) {
        const index = output.findIndex(item => item.dateLocal === row.dateLocal);
        output[index] = {
          ...output[index],
          dailyWeatherPattern: output[index].dailyWeatherPattern ? {
            ...output[index].dailyWeatherPattern,
            analogSequenceUsed: false,
            analogSequenceStatus: "insufficient-analog-years",
            analogSequenceCount: selected.length
          } : null
        };
      }
      continue;
    }
    const rawWeights = selected.map(row => Math.exp(-0.5 * row.distance));
    const weightTotal = rawWeights.reduce((a, b) => a + b, 0);
    const weighted = selected.map((candidate, index) => ({ ...candidate, weight: rawWeights[index] / weightTotal }));

    for (let day = 0; day < block.length; day++) {
      const samples = weighted.map(candidate => ({ row: candidate.sequence[day], weight: candidate.weight }));
      const wetProbability = samples.reduce((sum, sample) => sum + (sample.row.wetDay ? sample.weight : 0), 0) * 100;
      const precipitationMedian = weightedQuantile(samples, "precipitationMm", 0.5);
      const precipitationUpper = weightedQuantile(samples, "precipitationMm", 0.75);
      const temperatureMedian = samples.reduce((sum, sample) => sum + sample.row.temperatureMidpointC * sample.weight, 0);
      const minTemperatureMedian = weightedQuantile(samples, "temperatureMinC", 0.5);
      const maxTemperatureMedian = weightedQuantile(samples, "temperatureMaxC", 0.5);
      const targetRow = block[day];
      const index = output.findIndex(item => item.dateLocal === targetRow.dateLocal);
      const prior = output[index].dailyWeatherPattern ?? {};
      output[index] = {
        ...output[index],
        dailyWeatherPattern: {
          ...prior,
          analogSequenceUsed: true,
          analogSequenceStatus: "estimated",
          analogSequenceCount: selected.length,
          analogWetDayProbabilityPct: Math.round(wetProbability * 10) / 10,
          analogPrecipitationMedianMm: finite(precipitationMedian) ? Math.round(precipitationMedian * 10) / 10 : null,
          analogPrecipitationUpperQuartileMm: finite(precipitationUpper) ? Math.round(precipitationUpper * 10) / 10 : null,
          analogTemperatureMidpointC: finite(temperatureMedian) ? Math.round(temperatureMedian * 10) / 10 : null,
          analogTemperatureMinMedianC: finite(minTemperatureMedian) ? Math.round(minTemperatureMedian * 10) / 10 : null,
          analogTemperatureMaxMedianC: finite(maxTemperatureMedian) ? Math.round(maxTemperatureMedian * 10) / 10 : null,
          confidence: selected.length >= 10 ? "low" : "very-low"
        }
      };
    }
  }
  // Derive transitions only after whole historical sequences have been selected.
  // The wet-day percentage is an analog frequency, not an operational daily rain forecast.
  for (let index = 0; index < output.length; index++) {
    const row = output[index];
    const pattern = row.dailyWeatherPattern;
    if (!pattern?.analogSequenceUsed) continue;
    const wetFrequency = pattern.analogWetDayProbabilityPct;
    const priorRow = output[index - 1];
    const priorPattern = priorRow?.dailyWeatherPattern;
    const priorWet = priorPattern?.analogSequenceUsed && priorRow.leadDay === row.leadDay - 1
      ? priorPattern.analogWetDayProbabilityPct : null;
    const currentTemp = pattern.analogTemperatureMidpointC;
    const priorTemp = priorPattern?.analogSequenceUsed && priorRow.leadDay === row.leadDay - 1
      ? priorPattern.analogTemperatureMidpointC : null;
    let weatherType = !finite(wetFrequency) ? "資料不足"
      : wetFrequency >= 65 ? "偏濕／降雨日傾向"
      : wetFrequency <= 25 ? "偏乾／少雨傾向"
      : "乾濕混合型態";
    if (finite(priorWet) && priorWet >= 65 && finite(wetFrequency) && wetFrequency <= 25) {
      weatherType = "雨後轉晴傾向";
    } else if (finite(priorWet) && priorWet >= 65 && finite(wetFrequency) && wetFrequency >= 65) {
      weatherType = "連續偏濕傾向";
    } else if (finite(priorWet) && priorWet <= 25 && finite(wetFrequency) && wetFrequency <= 25) {
      weatherType = "持續偏乾傾向";
    }
    const temperatureChange = finite(currentTemp) && finite(priorTemp)
      ? Math.round((currentTemp - priorTemp) * 10) / 10 : null;
    const temperatureTransition = !finite(temperatureChange) ? "前日資料不足"
      : temperatureChange >= 1.5 ? "轉暖傾向"
      : temperatureChange <= -1.5 ? "轉涼傾向"
      : "溫度大致穩定";
    output[index] = {
      ...row,
      dailyWeatherPattern: {
        ...pattern,
        analogWetDayFrequencyPct: finite(wetFrequency) ? wetFrequency : null,
        analogWetDayProbabilityIsNotOperationalDailyForecastProbability: true,
        analogWeatherType: weatherType,
        temperatureChangeFromPreviousAnalogDayC: temperatureChange,
        temperatureTransition
      }
    };
  }
  return output;
}