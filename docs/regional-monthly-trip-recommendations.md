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
- Candidates within a monthly Top 3 are non-overlapping.
- D01-D16 uses available daily rain probability and/or rainfall amount.
- D17-D90 uses wet-day-frequency and qualitative precipitation tendency only. Wet-day frequency is not represented as a date-specific rain probability.
- D42-D45 remains a low-confidence EC46-to-SEAS5 transition bridge.
- Missing evidence is not imputed. Ranking scores are indicative and are not historically calibrated probabilities.
- Japan and South Korea are disqualified for forecast snow or estimated minimum temperature below 0°C.
- Yaeyama/Kohama (`JP-OKI-YAEYAMA`) is excluded.
- ERA5-Land and SEAS5 hindcast are not used.

## UI and deployment boundary

This is a data and recommendation-engine integration only. It does not alter the formal UI or deploy to the formal production branch. Preview deployment targets the `asia-eight-country-shared-engine` branch.
