const finite = value => typeof value === "number" && Number.isFinite(value);
const validDate = value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T12:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export const DAILY_FORECAST_FIELDS = Object.freeze([
  "weather_code", "precipitation_sum", "precipitation_probability_max",
  "temperature_2m_min", "temperature_2m_max",
  "apparent_temperature_min", "apparent_temperature_max"
]);
export const SNOW_FORECAST_FIELDS = Object.freeze(["snowfall_sum", "snow_depth_mean"]);

export function buildRegionalForecastSnapshot({
  subregion, countryCode, countryNameZh, label, representativeCourseId,
  representativeCourseName, timezone, representativePoint, retrievedAt,
  payload
} = {}) {
  if (typeof subregion !== "string" || !subregion.trim()) throw new TypeError("subregion is required");
  if (!["JP", "KR", "CN", "VN", "TH", "MY", "SG", "ID"].includes(countryCode)) throw new TypeError("unsupported countryCode");
  if (typeof timezone !== "string" || !timezone.trim()) throw new TypeError("timezone is required");
  if (!representativePoint || !finite(representativePoint.latitude) || !finite(representativePoint.longitude)) throw new TypeError("valid representativePoint is required");
  if (typeof retrievedAt !== "string" || !Number.isFinite(Date.parse(retrievedAt))) throw new TypeError("retrievedAt must be an ISO timestamp");
  const daily = payload?.daily;
  if (!Array.isArray(daily?.time) || daily.time.length < 1 || !daily.time.every(validDate)) throw new TypeError("daily.time must contain valid local dates");
  if (!daily.time.every((date, index) => index === 0 || date > daily.time[index - 1])) throw new TypeError("daily.time must be strictly increasing");
  const required = [...DAILY_FORECAST_FIELDS, ...(countryCode === "JP" || countryCode === "KR" ? SNOW_FORECAST_FIELDS : [])];
  const missing = required.filter(field => !Array.isArray(daily[field]) || daily[field].length !== daily.time.length);
  if (missing.length) throw new Error("missing or misaligned daily fields: " + missing.join(", "));
  const invalid = required.filter(field => daily[field].some(value => value !== null && !finite(value)));
  if (invalid.length) throw new Error("non-numeric daily values: " + invalid.join(", "));
  if (payload.timezone && payload.timezone !== timezone) throw new Error("provider timezone does not match representative timezone");
  return {
    schemaVersion: 1,
    recordType: "regional-daily-forecast-snapshot",
    geography: {
      subregionId: subregion,
      countryCode,
      countryNameZh: countryNameZh ?? countryCode,
      label: label ?? subregion,
      timezone,
      representativeCourseId: representativeCourseId ?? null,
      representativeCourseName: representativeCourseName ?? null,
      representativePoint: {
        latitude: representativePoint.latitude,
        longitude: representativePoint.longitude,
        purpose: "regional-climate-representative-point"
      }
    },
    provider: "Open-Meteo Forecast API",
    retrievedAt,
    issueTime: null,
    issueTimeNote: "Provider issue/initialization time is not exposed by this endpoint; retrievedAt must not be treated as issueTime.",
    model: payload.model ?? null,
    generationTimeMs: finite(payload.generationtime_ms) ? payload.generationtime_ms : null,
    providerGrid: {
      latitude: finite(payload.latitude) ? payload.latitude : null,
      longitude: finite(payload.longitude) ? payload.longitude : null,
      elevation: finite(payload.elevation) ? payload.elevation : null
    },
    units: { daily: payload.daily_units ?? null },
    forecast: {
      validDates: [...daily.time],
      daily: Object.fromEntries(required.map(field => [field, [...daily[field]]])),
      snowApplicable: countryCode === "JP" || countryCode === "KR"
    },
    quality: {
      expectedDays: 16,
      returnedDays: daily.time.length,
      completeRequiredFields: true,
      snowFieldsRequired: countryCode === "JP" || countryCode === "KR",
      nullValuesPreserved: true
    }
  };
}


export function isOkinawaLiveValidationExcluded({ countryCode, region, id } = {}) {
  return countryCode === "JP" &&
    (region === "沖繩" || (typeof id === "string" && id.startsWith("JP-OKI-")));
}
