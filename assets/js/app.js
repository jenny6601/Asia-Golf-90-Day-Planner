import { summarizeDaytimeHourly, summarizeForecaThreeHourlyDaytime } from "./daytime-weather.js";

const DATA_URL = "https://raw.githubusercontent.com/jenny6601/Asia-Golf-90-Day-Planner/asia-forecast-data/data/short-range-80-regions.json";
const catalogResponse = await fetch(new URL("../../config/global/weather-subregions.json", import.meta.url));
if (!catalogResponse.ok) throw new Error(`無法讀取八國分區目錄：HTTP ${catalogResponse.status}`);
const catalog = await catalogResponse.json();

const $ = id => document.getElementById(id);
const state = { region: null, document: null };
const countries = catalog.countries ?? [];
const providers = [
  ["visual_crossing", "Visual Crossing"],
  ["foreca", "Foreca"],
  ["open_meteo", "Open-Meteo"]
];
const cell = (v, suffix = "") => v === null || v === undefined ? "—" : `${v}${suffix}`;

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
    $("region-meta").textContent = "此分區尚無可用代表座標。";
    $("load-forecast").disabled = true; return;
  }
  $("load-forecast").disabled = false;
  $("region-meta").textContent = `${region.label}｜代表座標 ${coords.latitude.toFixed(4)}, ${coords.longitude.toFixed(4)}｜時區 ${coords.timezone ?? "未提供"}。座標僅作區域天氣代表點。`;
}
function renderTable(headers, rows, className = "weather-table") {
  const table = document.createElement("div"); table.className = className;
  const head = document.createElement("div"); head.className = "weather-row weather-head";
  headers.forEach(label => { const span = document.createElement("span"); span.textContent = label; head.append(span); });
  table.append(head);
  rows.forEach(values => {
    const row = document.createElement("div"); row.className = "weather-row";
    values.forEach(value => { const span = document.createElement("span"); span.textContent = value; row.append(span); });
    table.append(row);
  });
  return table;
}
function providerRegion(key) {
  return state.document?.regions?.[state.region.id]?.providers?.[key];
}
function sourceDates(source) {
  const rows = source?.hourly ?? source?.three_hourly ?? [];
  return [...new Set(rows.map(row => String(row.time_local).slice(0,10)))].sort();
}
function allDates() {
  return sourceDates(providerRegion("open_meteo"));
}
function intervalOverlapsDaytime(timeLocal) {
  const match = String(timeLocal ?? "").match(/^\\d{4}-\\d{2}-\\d{2}T(\\d{2}):(\\d{2})/);
  if (!match) return false;
  const end = Number(match[1]) * 60 + Number(match[2]);
  const start = end - 180;
  return start < 15 * 60 && end > 9 * 60;
}
function intervalLabel(timeLocal) {
  const match = String(timeLocal ?? "").match(/^(\\d{4}-\\d{2}-\\d{2})T(\\d{2}):(\\d{2})/);
  if (!match) return "—";
  const end = Number(match[2]) * 60 + Number(match[3]);
  const start = end - 180;
  const fmt = value => `${String(Math.floor(((value % 1440) + 1440) % 1440 / 60)).padStart(2,"0")}:${String(((value % 60) + 60) % 60).padStart(2,"0")}`;
  return `${fmt(start)}–${fmt(end)}`;
}
function dailyRows(key) {
  const source = providerRegion(key);
  if (!source) return [];
  if (source.temporal_resolution === "3-hourly") {
    return sourceDates(source).map(date => {
      const summary = summarizeForecaThreeHourlyDaytime((source.three_hourly ?? []).map(row => ({
        time: row.time_local,
        precipitationAccumulationPeriodHours: row.interval_hours,
        precipitationMm: row.precipitation_mm,
        precipitationProbabilityPct: row.precipitation_probability_pct
      })), {date});
      const selected = (source.three_hourly ?? []).filter(row => row.time_local.slice(0,10) === date);
      const temps = selected.filter(row => row.time_local.slice(11,16) >= "09:00" && row.time_local.slice(11,16) <= "15:00").map(row => row.temperature_c).filter(Number.isFinite);
      return [date, cell(summary.daytimeRainProbabilityReferencePct,"%"), cell(summary.daytimeRainfallMm," mm"),
        temps.length ? `${Math.min(...temps)} / ${Math.max(...temps)}°C` : "—"];
    });
  }
  return sourceDates(source).map(date => {
    const rows = (source.hourly ?? []).filter(row => row.time_local.startsWith(date));
    const summary = summarizeDaytimeHourly(rows.map(row => ({
      time: row.time_local, precipitationMm: row.precipitation_mm,
      precipitationProbabilityPct: row.precipitation_probability_pct, temperatureC: row.temperature_c
    })), {date});
    return [date, cell(summary.daytimeRainProbabilityReferencePct,"%"), cell(summary.daytimeRainfallMm," mm"),
      summary.daytimeTemperatureMinC === null ? "—" : `${summary.daytimeTemperatureMinC} / ${summary.daytimeTemperatureMaxC}°C`];
  });
}
function renderDaily() {
  const host = $("daily-results"); host.replaceChildren();
  const dates = allDates();
  if (!dates.length) { host.textContent = "目前沒有可用的日間日期資料。"; return; }
  providers.forEach(([key,label]) => {
    const card = document.createElement("article"); card.className = "weather-card";
    const title = document.createElement("h3"); title.textContent = `${label}｜09:00–15:00 日間摘要`; card.append(title);
    const meta = document.createElement("p"); meta.className = "weather-meta";
    const generated = providerRegion(key)?.generated_at;
    meta.textContent = `來源更新時間：${generated ?? "未提供"}`; card.append(meta);
    card.append(renderTable(["日期","降雨機率參考","日間雨量","日間溫度低／高"], dailyRows(key), "weather-table daily-table"));
    host.append(card);
  });
}
function renderSelectedDate(date) {
  const host = $("hourly-results"); host.replaceChildren();
  providers.forEach(([key,label]) => {
    const source = providerRegion(key);
    const card = document.createElement("article"); card.className = "weather-card";
    const title = document.createElement("h3"); title.textContent = label; card.append(title);
    const meta = document.createElement("p"); meta.className = "weather-meta";
    meta.textContent = `來源更新時間：${source?.generated_at ?? "未提供"}｜原生解析度：${source?.temporal_resolution ?? "無資料"}`; card.append(meta);
    if (!source) { card.append(document.createTextNode("此分區沒有此來源資料。")); host.append(card); return; }
    if (source.temporal_resolution === "3-hourly") {
      const rows = (source.three_hourly ?? []).map(row => ({
        time: row.time_local, precipitationAccumulationPeriodHours: row.interval_hours,
        precipitationMm: row.precipitation_mm, precipitationProbabilityPct: row.precipitation_probability_pct
      }));
      const summary = summarizeForecaThreeHourlyDaytime(rows, {date});
      const summaryLine = document.createElement("p"); summaryLine.className = "risk-summary";
      summaryLine.textContent = `09:00–15:00 降雨量：${cell(summary.daytimeRainfallMm," mm")}｜三小時區間降雨機率最高參考值：${cell(summary.daytimeRainProbabilityReferencePct,"%")}｜${summary.exactDaytimeCoverage ? "完整涵蓋日間時段" : "區間未完整涵蓋日間時段，不計算日間總雨量"}`;
      card.append(summaryLine);
      const selected = (source.three_hourly ?? []).filter(row =>
        row.time_local.slice(0,10) === date && intervalOverlapsDaytime(row.time_local)
      );
      const rowsOut = selected.map(row => [
        intervalLabel(row.time_local),cell(row.precipitation_probability_pct,"%"),
        cell(row.precipitation_mm," mm"),cell(row.temperature_c,"°C")
      ]);
      if (!rowsOut.length) card.append(document.createTextNode("此日期沒有與 09:00–15:00 重疊的 Foreca 區間資料。"));
      else card.append(renderTable(["重疊三小時區間","區間降雨機率","區間累積雨量","區間氣溫"], rowsOut, "weather-table daytime-table"));
    } else {
      const selected = (source.hourly ?? []).filter(row => row.time_local.startsWith(date));
      const summary = summarizeDaytimeHourly(selected.map(row => ({
        time: row.time_local, precipitationMm: row.precipitation_mm,
        precipitationProbabilityPct: row.precipitation_probability_pct, temperatureC: row.temperature_c
      })), {date});
      const summaryLine = document.createElement("p"); summaryLine.className = "risk-summary";
      summaryLine.textContent = `09:00–15:00 日間雨量 ${cell(summary.daytimeRainfallMm," mm")}｜時段降雨機率最高參考值 ${cell(summary.daytimeRainProbabilityReferencePct,"%")}｜日間氣溫 ${cell(summary.daytimeTemperatureMinC,"°C")}–${cell(summary.daytimeTemperatureMaxC,"°C")}｜資料 ${summary.hoursReturned}/6 小時`;
      card.append(summaryLine);
      const rowsOut = selected.map(row => [row.time_local.slice(11,16),cell(row.precipitation_probability_pct,"%"),cell(row.precipitation_mm," mm"),cell(row.temperature_c,"°C")]);
      card.append(renderTable(["當地時間","降雨機率","小時雨量","氣溫"], rowsOut, "weather-table daytime-table"));
    }
    host.append(card);
  });
}
async function loadForecast() {
  const region = selectedRegion();
  if (!region) return;
  state.region = region;
  const button = $("load-forecast"), status = $("forecast-status");
  button.disabled = true; status.textContent = "正在讀取三來源 80 區發布資料…";
  $("daily-results").replaceChildren(); $("daytime-panel").hidden = true;
  try {
    const response = await fetch(DATA_URL, {cache:"no-store"});
    if (!response.ok) throw new Error(`三來源資料尚未發布（HTTP ${response.status}）`);
    const document = await response.json();
    if (document.region_count !== 80 || !document.regions?.[region.id]) throw new Error("發布資料未包含完整 80 區或目前分區");
    state.document = document;
    renderDaily();
    const dates = allDates();
    if (!dates.length) throw new Error("此分區沒有可用的日間預報日期");
    const dateInput = $("forecast-date");
    dateInput.min = dates[0]; dateInput.max = dates.at(-1); dateInput.value = dates[0];
    dateInput.onchange = () => renderSelectedDate(dateInput.value);
    $("daytime-panel").hidden = false; renderSelectedDate(dateInput.value);
    const counts = providers.map(([key,label]) => `${label} ${providerRegion(key)?.temporal_resolution ?? "缺資料"}`).join("｜");
    status.textContent = `讀取成功｜三來源｜${dates.length} 個日期｜${counts}｜發布時間 ${document.generated_at}`;
  } catch (error) {
    status.textContent = `讀取失敗：${error.message}。不以其他來源或合成資料替代。`;
  } finally { button.disabled = false; }
}
$("load-forecast").addEventListener("click", loadForecast);
populateCountries();
