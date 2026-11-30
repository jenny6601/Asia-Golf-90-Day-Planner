import { summarizeDaytimeHourly } from "./daytime-weather.js";

const catalogResponse = await fetch(new URL("../../config/global/weather-subregions.json", import.meta.url));
if (!catalogResponse.ok) throw new Error(`無法讀取八國分區目錄：HTTP ${catalogResponse.status}`);
const catalog = await catalogResponse.json();

const $ = id => document.getElementById(id);
const state = { country: null, region: null, payload: null };
const countries = catalog.countries ?? [];
const cell = (v, suffix = "") => v === null || v === undefined ? "—" : `${v}${suffix}`;
const dateLabel = (date, timezone) => new Intl.DateTimeFormat("zh-TW", {dateStyle:"medium", timeZone:timezone}).format(new Date(date + "T12:00:00Z"));

function addOption(select, label, value) {
  const option = document.createElement("option");
  option.textContent = label; option.value = value; select.append(option);
}
function selectedCountry() { return countries.find(x => x.countryCode === $("country-select").value); }
function selectedRegion() { return selectedCountry()?.subregions?.find(x => x.id === $("region-select").value); }

function populateCountries() {
  const select = $("country-select"); select.replaceChildren();
  countries.forEach(country => addOption(select, country.countryNameZh, country.countryCode));
  select.addEventListener("change", populateRegions);
  populateRegions();
}
function populateRegions() {
  const country = selectedCountry(), select = $("region-select");
  select.replaceChildren();
  (country?.subregions ?? []).forEach(region => addOption(select, region.label, region.id));
  select.onchange = updateRegionMeta;
  updateRegionMeta();
}
function updateRegionMeta() {
  const region = selectedRegion(), coords = region?.candidateCoordinates;
  if (!region || !coords || !Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude)) {
    $("region-meta").textContent = "此分區尚無可用代表座標，暫不能讀取即時預報。";
    $("load-forecast").disabled = true; return;
  }
  $("load-forecast").disabled = false;
  $("region-meta").textContent = `${region.label}｜代表座標 ${coords.latitude.toFixed(4)}, ${coords.longitude.toFixed(4)}｜時區 ${coords.timezone ?? "未提供"}｜目錄狀態：${region.coverageStatus ?? "未標示"}。座標僅作區域天氣代表點。`;
}
function renderTable(headers, rows, className = "weather-table") {
  const table = document.createElement("div"); table.className = className;
  const head = document.createElement("div"); head.className = "weather-row weather-head";
  headers.forEach(text => { const span = document.createElement("span"); span.textContent = text; head.append(span); });
  table.append(head);
  rows.forEach(values => { const row = document.createElement("div"); row.className = "weather-row";
    values.forEach(value => { const span = document.createElement("span"); span.textContent = value; row.append(span); });
    table.append(row);
  });
  return table;
}
function renderDaily(data, timezone) {
  const host = $("daily-results"); host.replaceChildren();
  const card = document.createElement("article"); card.className = "weather-card";
  const title = document.createElement("h3"); title.textContent = `${state.region.label}｜16 天日預報`; card.append(title);
  const rows = data.daily.time.map((date, i) => [
    dateLabel(date, timezone),
    cell(data.daily.precipitation_probability_max?.[i], "%"),
    cell(data.daily.precipitation_sum?.[i], " mm"),
    `${cell(data.daily.temperature_2m_min?.[i], "°C")} / ${cell(data.daily.temperature_2m_max?.[i], "°C")}`
  ]);
  card.append(renderTable(["日期","日最高降雨機率","日累積雨量","最低／最高溫"], rows, "weather-table daily-table"));
  host.append(card);
}
function renderDaytime(date) {
  const hourly = state.payload?.hourly;
  if (!hourly) return;
  const records = hourly.time.map((time, i) => ({
    time,
    precipitationMm: hourly.precipitation?.[i],
    precipitationProbabilityPct: hourly.precipitation_probability?.[i],
    temperatureC: hourly.temperature_2m?.[i]
  }));
  const summary = summarizeDaytimeHourly(records, {date});
  $("daytime-summary").textContent = summary.status === "available"
    ? `09:00–15:00 日間雨量 ${cell(summary.daytimeRainfallMm, " mm")}｜時段降雨機率參考值（區間最高）${cell(summary.daytimeRainProbabilityReferencePct, "%")}｜日間氣溫 ${cell(summary.daytimeTemperatureMinC, "°C")}–${cell(summary.daytimeTemperatureMaxC, "°C")}`
    : `資料不完整：取得 ${summary.hoursReturned}/${summary.expectedHours} 個預報小時；不以推估值補齊。`;
  const rows = summary.records.map(x => [
    x.time.slice(11,16), cell(x.precipitationProbabilityPct,"%"),
    cell(x.precipitationMm," mm"), cell(x.temperatureC,"°C")
  ]);
  const host = $("hourly-results"); host.replaceChildren();
  const card = document.createElement("article"); card.className = "weather-card";
  card.append(renderTable(["當地時間","降雨機率","小時雨量","氣溫"], rows, "weather-table daytime-table"));
  host.append(card);
}
async function loadForecast() {
  const region = selectedRegion(), coords = region?.candidateCoordinates;
  if (!region || !coords) return;
  state.region = region;
  const timezone = coords.timezone || "auto";
  const button = $("load-forecast"), status = $("forecast-status");
  button.disabled = true; status.textContent = "正在讀取所選分區的預報資料…";
  $("daily-results").replaceChildren(); $("daytime-panel").hidden = true;
  try {
    const params = new URLSearchParams({
      latitude: String(coords.latitude), longitude: String(coords.longitude),
      timezone, forecast_days: "16",
      daily: "precipitation_probability_max,precipitation_sum,temperature_2m_min,temperature_2m_max",
      hourly: "precipitation_probability,precipitation,temperature_2m"
    });
    const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
    if (!response.ok) throw new Error(`Open-Meteo HTTP ${response.status}`);
    const payload = await response.json();
    if (!payload.daily?.time?.length || !payload.hourly?.time?.length) throw new Error("回傳資料缺少日預報或逐時欄位");
    state.payload = payload;
    renderDaily(payload, timezone);
    const dateInput = $("forecast-date");
    dateInput.min = payload.daily.time[0]; dateInput.max = payload.daily.time.at(-1); dateInput.value = payload.daily.time[0];
    dateInput.onchange = () => renderDaytime(dateInput.value);
    $("daytime-panel").hidden = false; renderDaytime(dateInput.value);
    const fetched = new Date().toLocaleString("zh-TW", {timeZone:timezone});
    status.textContent = `讀取成功｜Open-Meteo｜${payload.daily.time.length} 天｜當地時區 ${timezone}｜讀取時間 ${fetched}`;
  } catch (error) {
    status.textContent = `讀取失敗：${error.message}。沒有以合成資料替代。`;
  } finally { button.disabled = false; }
}
$("load-forecast").addEventListener("click", loadForecast);
populateCountries();
