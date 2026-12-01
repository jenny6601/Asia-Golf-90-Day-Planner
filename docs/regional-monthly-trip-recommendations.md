# Regional Monthly Golf Trip Recommendations

## Generated output

The development forecast build writes recommendation results into:

`public/data/long-range/asia-eight-country-90-day-v1.json`

- `tripRecommendations`: compact per-region monthly Top 3 results.
- `tripRecommendationCoverage`: build-time coverage audit.
- `forecast.regionPlans`: source 90-day daily records.

## Recommendation rules

- Exactly the eight configured countries and 79 active subregions are included.
- Each subregion is ranked independently; there is no cross-country aggregate ranking.
- Each candidate is a five-day / four-night trip, with golf on the middle three consecutive days.
- Monthly grouping is based on the three golf dates. The two travel dates may fall in an adjacent month.
- Candidates within a monthly Top 3 are non-overlapping. When possible, the three windows represent early, middle, and late month rather than clustering around adjacent dates.
- A score gap of 3 points or less from the best selected window is treated as an indistinguishable tier (`同級推薦`); the engine does not present small score differences as meaningful weather advantages.
- Each selected window exposes `scoreGapFromBest`, `recommendationTier`, `differenceAssessment`, and `rankingConfidence`. A wider score spread is described as a discernible score difference, not a calibrated probability or guarantee.
- D01-D16 uses available daily rain probability and/or rainfall amount.
- D17-D90 uses wet-day-frequency and qualitative precipitation tendency only. Wet-day frequency is not represented as a date-specific rain probability.
- D42-D45 remains a low-confidence EC46-to-SEAS5 transition bridge.
- Missing evidence is not imputed. Ranking scores are indicative and are not historically calibrated probabilities.
- Japan and South Korea are disqualified for forecast snow or estimated minimum temperature below 0°C.
- Yaeyama/Kohama (`JP-OKI-YAEYAMA`) is excluded.
- ERA5-Land and SEAS5 hindcast are not used.

## UI and deployment boundary

This is a data and recommendation-engine integration only. It does not alter the formal UI or deploy to the formal production branch. Preview deployment targets the `asia-eight-country-shared-engine` branch.


## Interpretation of monthly rankings

The Top 3 is a shortlist of representative five-day trip windows, not a claim that rank 1 is materially better than rank 2 or 3. If the score spread among selected windows is at most 3 points, all windows are marked as having no clear difference from the best candidate. If the spread is larger, only candidates more than 3 points behind are marked as relatively weaker. Long-range forecast uncertainty remains explicit.


## Daily weather-pattern layer (V1)

- D17-D90 receives a daily pattern annotation derived from each region's calendar-day climate normal and the existing EC46/SEAS5 broad signal.
- Wetness is compared with the same region's same-month median, so the normal seasonal wet/dry cycle is not automatically called a forecast anomaly.
- Each day is classified as above-seasonal, near-seasonal, or below-seasonal wetness background; temperature is similarly classified relative to that month's daily baseline.
- Consecutive same-class days are identified as persistent background patterns. These are pattern descriptions, not claims that rain will occur on a particular day.
- Wet-day frequency remains a climatological frequency estimate, never a daily rain probability. No daily rainfall amount, daily rain event, or weather code is synthesized.
- This is a first-stage pattern-classification layer, **not yet an analog-year sequence model**. The current stored climate file contains 365 calendar-day normals, not the underlying 1991-2020 daily weather sequences needed to estimate observed wet/dry transition probabilities.
- Eight countries and all 79 active regions share the same method. Okinawa north/central/south and Miyakojima remain included; Yaeyama remains excluded.


## Latest development build verification (2026-12-01)

- Forecast output regenerated successfully after the daily-pattern contract was added.
- Coverage: 79/79 active regions and 7,110 daily records.
- Record status: 6,952 available and 158 unavailable; unavailable inputs remain unavailable rather than being fabricated.
- Monthly recommendations: 316 region-month lists, 206 non-empty lists, 602 ranked five-day windows.
- The generated JSON passed the pattern contract: D17-D90 contains pattern metadata; D01-D16 remains untouched; long-range daily rain probability and rainfall amount remain null.
- The development preview was deployed from the validated source branch. Formal production branch and UI were not changed.


## Signal-conditioned analog daily sequences (development module)

- `assets/js/analog-daily-sequence-engine.js` accepts region-specific multi-year daily records and selects whole historical 7-day sequences whose temperature and wet-day-frequency anomalies resemble the current broad EC46/SEAS5 signal.
- Whole-week sequence weighting preserves observed multi-day wet/dry persistence; the engine does not generate each day independently.
- The optional input is `historicalDailyRecordsByRegion` on `buildEightCountry90DayForecast`. No historical series are fabricated when a region has no qualifying input.
- Outputs are explicitly marked uncalibrated analog estimates. They are not deterministic daily forecasts and are not yet eligible for trip ranking.
- The existing stored 365-day calendar-normal file is not a multi-year daily sequence archive and cannot, by itself, train this analog method. Do not substitute the old ERA5-Land pilot files or SEAS5 hindcast; both remain excluded.
- The optional analog input is currently not populated for the 79-region production build. The module and tests are in place; region-level historical daily sequence coverage must be sourced and quality-checked before analog estimates can appear in the 90-day output.


## Daily analog-history acquisition

- Builder: `scripts/build-analog-daily-history-archive.mjs`.
- Workflow: `.github/workflows/build-analog-daily-history-archive.yml`.
- Source: the same Open-Meteo Historical Weather API / ERA5 reanalysis already used by the project; this is not ERA5-Land.
- Period: 1991-01-01 through 2020-12-31, local calendar dates.
- Fields only: daily precipitation sum, daily minimum temperature, and daily maximum temperature. Wind, dew point, and station observations are not requested.
- Coverage: 79 active regions. Yaeyama/Kohama is explicitly excluded.
- Acquisition is split into eight regional batches. Each completed batch is saved and committed so a later run can resume without redownloading validated regions.
- Each region archive is accepted only when all 10,958 dates and all three daily fields have matching lengths and a continuous date axis. Missing source values remain null.
- The forecast builder reads these archives only when the manifest confirms all 79 active regions are complete. Until then, the analog engine remains inactive in the 90-day output.
