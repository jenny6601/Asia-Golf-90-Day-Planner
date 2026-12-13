# Six-source daylight forecast evaluation — Phase 1

This phase adds raw hourly snapshots for Xweather and World Weather Online (WWO) to the existing Asia eight-country provider evaluation. It does not change the PWA production fusion or user interface.

## Fixed provider set

1. Visual Crossing
2. Foreca
3. WeatherAPI
4. OpenWeather
5. Xweather
6. World Weather Online

## Scope

- Exactly the existing 80 regional representatives across JP, KR, CN, VN, TH, MY, SG and ID.
- Eight manually dispatched batches of 10 regions each.
- Xweather hourly forecast endpoint, up to 15 days.
- WWO local weather endpoint with `tp=1`, up to 14 days subject to the account plan.
- Store retrieval timestamp, valid local timestamp, coordinates, timezone, precipitation amount/probability, temperature and feels-like temperature.
- Keep missing values as null; never convert missing precipitation to zero.
- Do not publish provider credentials or raw request URLs containing credentials.

## Operational controls

- Manual dispatch only; no recurring schedule is enabled in this phase.
- Run one batch first and inspect request quota, returned period coverage and timezone parsing before running the remaining seven.
- Secret names expected by the workflow: `XWEATHER_ID`, `XWEATHER_SECRET`, `WORLD_WEATHER_ONLINE_SECRET_KEY`.
- Credentials can be mapped to these names in GitHub Actions secrets without exposing values in code.

## Evaluation policy

- Compare like-for-like forecasts using the same retrieval cycle and valid local hour.
- Daylight evaluation is 09:00–15:00 local golf-course time.
- Main metrics: precipitation MAE, rain-event hit rate, false-alarm rate, missed-rain rate, hourly temperature MAE, feels-like MAE and coverage.
- Split scores by provider, country/region and forecast lead-time buckets (0–24h, 24–72h, 4–7d, 8–14d).
- Do not adjust production weights or trip-date rankings until sufficient matched observations exist.
- Existing 15–90 day approach remains separate; these two APIs do not provide 90-day deterministic hourly forecasts.
