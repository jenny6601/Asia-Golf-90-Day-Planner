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
