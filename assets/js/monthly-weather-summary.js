/**
 * Monthly golf-weather summary.
 * Rain frequency is a wet-day frequency estimate for long range, not a
 * calibrated daily rain probability. Rain amount is the estimated calendar-day
 * mean. Missing fields are never silently replaced with extreme values.
 */
export function classifyMonthlyDay({ rainFrequency, rainAmount, highTemp }) {
  const hasFrequency = Number.isFinite(rainFrequency);
  const hasAmount = Number.isFinite(rainAmount);
  const tooHot = Number.isFinite(highTemp) && highTemp > 33;
  if (!hasFrequency && !hasAmount) {
    return tooHot ? { grade: 3, status: "不適", playable: false } : null;
  }

  let grade;
  if (hasFrequency && hasAmount) {
    grade = rainFrequency < 30 && rainAmount < 1 ? 0
      : rainFrequency < 45 && rainAmount < 2 ? 1
      : rainFrequency < 60 && rainAmount < 4 ? 2 : 3;
  } else if (hasFrequency) {
    grade = rainFrequency < 30 ? 0 : rainFrequency < 45 ? 1 : rainFrequency < 60 ? 2 : 3;
  } else {
    grade = rainAmount < 1 ? 0 : rainAmount < 2 ? 1 : rainAmount < 4 ? 2 : 3;
  }

  if (tooHot) grade = 3;
  return { grade, status: grade === 3 ? "不適" : grade === 2 ? "可打" : "適打", playable: grade <= 1 };
}

export function summarizeMonthlyWeather(days, today, expectedDates = []) {
  const future = (days || []).filter(day => day?.date >= today);
  const valid = future.filter(day => Number.isInteger(day.grade) && day.grade >= 0 && day.grade <= 3);
  const counts = {
    suitable: valid.filter(day => day.grade <= 1).length,
    watch: valid.filter(day => day.grade === 2).length,
    poor: valid.filter(day => day.grade === 3).length
  };
  const expected = expectedDates.filter(date => date >= today).length || future.length;
  const coverage = expected ? valid.length / expected : 0;
  const suitableRatio = valid.length ? counts.suitable / valid.length : 0;
  const poorRatio = valid.length ? counts.poor / valid.length : 0;

  const winterClosureDays = valid.filter(day => day.winterClosure).length;
  let label = "資料不足";
  let description = "可評估日期不足，暫不判定本月整體天氣。";
  if (valid.length && winterClosureDays === valid.length) {
    label = "冬季休場";
    description = "代表球場本月全月處於官方公告的冬季休場期間，天氣條件不代表可實際預約開球。";
  } else if (valid.length && coverage >= 0.5) {
    if (suitableRatio >= 0.7 && poorRatio <= 0.15) {
      label = "整體適打";
      description = "多數可評估日期的降雨、低溫及降雪風險較低，適合安排球敘。";
    } else if (suitableRatio >= 0.5 && poorRatio <= 0.25) {
      label = "大致適打";
      description = "整體條件尚可，部分日期仍需留意降雨或低溫等天氣風險。";
    } else if (suitableRatio >= 0.3) {
      label = "天氣條件需留意";
      description = "適打日期與不利天氣日期交錯，建議挑選較佳時段。";
    } else {
      label = "不優先安排";
      const freezingDays = valid.filter(day => day.freezingRisk || (Number.isFinite(day.lowTemp) && day.lowTemp <= 0)).length;
      const forecastSnowDays = valid.filter(day => day.snowAdjusted).length;
      const historicalSnowValues = valid.map(day => day.historicalSnowFrequency).filter(Number.isFinite);
      const historicalSnowFrequency = historicalSnowValues.length
        ? historicalSnowValues.reduce((sum, value) => sum + value, 0) / historicalSnowValues.length
        : null;
      const environmentalReasons = [];
      if (freezingDays) environmentalReasons.push("低溫不利（"+freezingDays+"天最低溫≤0°C）");
      if (forecastSnowDays) environmentalReasons.push("有"+forecastSnowDays+"天預報降雪訊號");
      if (Number.isFinite(historicalSnowFrequency) && historicalSnowFrequency >= 30) {
        environmentalReasons.push("歷史同期降雪日比例約"+Math.round(historicalSnowFrequency)+"%，降雪風險偏高");
      }
      const rainPoorDays = valid.filter(day => day.grade === 3 && !day.freezingRisk && !day.snowAdjusted).length;
      if (rainPoorDays) environmentalReasons.push("另有"+rainPoorDays+"天降雨條件不利");
      description = environmentalReasons.length
        ? environmentalReasons.join("；")+"，冬季天候不利，故不優先安排。"
        : "較多日期未達適打門檻，建議改選其他月份。";
    }
  }
  if (winterClosureDays > 0 && winterClosureDays < valid.length) description += " 另有 " + winterClosureDays + " 天為代表球場官方冬季休場日期。";
  return { label, description, counts, validDays: valid.length, expectedDays: expected, coverage, winterClosureDays };
}

/** Select the first source that actually contains a finite value for a metric. */
export function firstAvailableMetric(...values) {
  return values.find(Number.isFinite) ?? null;
}

/** Median of finite values; robust to a single outlying forecast provider. */
export function medianAvailableMetric(values) {
  const sorted=(Array.isArray(values)?values:[]).filter(Number.isFinite).sort((a,b)=>a-b);
  if(!sorted.length)return null;
  const middle=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;
}
