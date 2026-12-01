import test from "node:test";
import assert from "node:assert/strict";
import {OKINAWA_ZONES,fetchOkinawa16DayForecast,fetchCourseForecast,clearCourseForecastCache} from "../assets/js/weather-api.js";

test("Okinawa adapter requests three distinct representative zones", async () => {
  const urls=[];
  const mockFetch=async url=>{
    urls.push(new URL(url));
    return {ok:true,json:async()=>({
      timezone:"Asia/Tokyo",latitude:26.5,longitude:127.8,generationtime_ms:1.2,
      daily:{time:["2026-11-23"],precipitation_sum:[0],precipitation_probability_max:[10],temperature_2m_min:[20],temperature_2m_max:[25],wind_speed_10m_max:[5]},
      hourly:{time:["2026-11-23T00:00"],temperature_2m:[22]}
    })};
  };
  const result=await fetchOkinawa16DayForecast(mockFetch);
  assert.equal(urls.length,3);
  assert.equal(result.zones.length,3);
  assert.deepEqual(result.zones.map(x=>x.zone.id),["north","central","south"]);
  for(const url of urls){
    assert.equal(url.searchParams.get("forecast_days"),"16");
    assert.equal(url.searchParams.get("timezone"),"Asia/Tokyo");
    assert.equal(url.searchParams.get("wind_speed_unit"),"ms");
    assert.match(url.searchParams.get("hourly"),/apparent_temperature/);
    assert.match(url.searchParams.get("hourly"),/precipitation_probability/);
    assert.match(url.searchParams.get("hourly"),/wind_gusts_10m/);
    assert.match(url.searchParams.get("daily"),/wind_gusts_10m_max/);
  }
  assert.deepEqual(OKINAWA_ZONES.map(x=>x.place),["名護市","沖繩市","那霸市"]);
});

test("Okinawa adapter fails closed on provider HTTP errors", async () => {
  await assert.rejects(
    fetchOkinawa16DayForecast(async()=>({ok:false,status:503})),
    /API HTTP 503/
  );
});

test("course forecast requests daily weather condition and apparent temperature for seven-day display",async()=>{
 let requested;
 const course={id:"test",name:"Test Course",latitude:26.2,longitude:127.7,timezone:"Asia/Tokyo"};
 const result=await fetchCourseForecast([course],async url=>{
  requested=new URL(url);
  return {ok:true,json:async()=>({timezone:"Asia/Tokyo",latitude:26.2,longitude:127.7,
   daily:{time:["2026-12-01"],weather_code:[1],apparent_temperature_min:[16],apparent_temperature_max:[23]},
   hourly:{time:["2026-12-01T06:00"],temperature_2m:[18],apparent_temperature:[17]}})};
 });
 assert.match(requested.searchParams.get("daily"),/weather_code/);
 assert.match(requested.searchParams.get("daily"),/apparent_temperature_min/);
 assert.match(requested.searchParams.get("daily"),/apparent_temperature_max/);
 assert.equal(result.courses[0].daily.weather_code[0],1);
});

test("snowfall fields are requested only for Japan and Korea courses",async()=>{
 for(const countryCode of ["JP","KR","TH"]){
  let daily;
  await fetchCourseForecast([{id:"test",name:"Test",countryCode,latitude:1,longitude:1,timezone:"Asia/Tokyo"}],async url=>{
   daily=new URL(url).searchParams.get("daily");
   return {ok:true,json:async()=>({timezone:"Asia/Tokyo",latitude:1,longitude:1,daily:{time:["2026-12-01"],snowfall_sum:[0],snow_depth_mean:[0]},hourly:{time:["2026-12-01T06:00"]}})};
  });
  assert.equal(daily.includes("snowfall_sum"),countryCode==="JP"||countryCode==="KR");
  assert.equal(daily.includes("snow_depth_mean"),countryCode==="JP"||countryCode==="KR");
 }
});


test("Japan and Korea course forecasts preserve real snowfall and snow-depth values",async()=>{
 for(const countryCode of ["JP","KR"]){
  const daily={time:["2026-12-01","2026-12-02"],weather_code:[71,3],snowfall_sum:[2.4,0],snow_depth_mean:[1.2,0]};
  const result=await fetchCourseForecast([{id:"snow-test",name:"Snow Test",countryCode,latitude:35,longitude:139,timezone:"Asia/Tokyo"}],async()=>({
   ok:true,json:async()=>({timezone:"Asia/Tokyo",latitude:35,longitude:139,daily,hourly:{time:["2026-12-01T06:00"]}})
  }));
  assert.deepEqual(result.courses[0].daily.snowfall_sum,[2.4,0]);
  assert.deepEqual(result.courses[0].daily.snow_depth_mean,[1.2,0]);
  assert.deepEqual(result.courses[0].daily.weather_code,[71,3]);
 }
});

test("missing snowfall fields remain missing and are not fabricated as zero",async()=>{
 const result=await fetchCourseForecast([{id:"missing-snow",name:"Missing Snow",countryCode:"JP",latitude:35,longitude:139,timezone:"Asia/Tokyo"}],async()=>({
  ok:true,json:async()=>({timezone:"Asia/Tokyo",latitude:35,longitude:139,daily:{time:["2026-12-01"],weather_code:[3]},hourly:{time:["2026-12-01T06:00"]}})
 }));
 const daily=result.courses[0].daily;
 assert.equal(daily.snowfall_sum,undefined);
 assert.equal(daily.snow_depth_mean,undefined);
});


test("course forecast reuses the same five-minute snapshot across report views",async()=>{
 const course={id:"shared-cache-test",name:"Shared Cache",latitude:26.2,longitude:127.7,timezone:"Asia/Taipei"};
 let requests=0;
 const mockFetch=async()=>{requests++;return {ok:true,json:async()=>({
  timezone:"Asia/Taipei",latitude:26.2,longitude:127.7,
  daily:{time:["2026-12-15"],temperature_2m_max:[19],temperature_2m_min:[12]},
  hourly:{time:["2026-12-15T09:00"],temperature_2m:[18]}
 })}};
 clearCourseForecastCache(mockFetch);
 const first=await fetchCourseForecast([course],mockFetch);
 const second=await fetchCourseForecast([course],mockFetch);
 assert.equal(requests,1);
 assert.equal(first.courses[0].daily.temperature_2m_max[0],19);
 assert.equal(second.courses[0].daily.temperature_2m_max[0],19);
 assert.equal(first.courses[0].fetchedAt,second.courses[0].fetchedAt);
});

test("course forecast coalesces concurrent requests for the same course",async()=>{
 const course={id:"shared-inflight-test",name:"Shared Inflight",latitude:26.2,longitude:127.7};
 let requests=0,release;
 const gate=new Promise(resolve=>{release=resolve});
 const mockFetch=async()=>{requests++;await gate;return {ok:true,json:async()=>({
  timezone:"Asia/Tokyo",latitude:26.2,longitude:127.7,
  daily:{time:["2026-12-15"]},hourly:{time:["2026-12-15T09:00"]}
 })}};
 clearCourseForecastCache(mockFetch);
 const a=fetchCourseForecast([course],mockFetch),b=fetchCourseForecast([course],mockFetch);
 await Promise.resolve();
 release();
 await Promise.all([a,b]);
 assert.equal(requests,1);
});
