# Production Top 3 Integration Staging Package

Status: research-only staging package. Not deployed and not merged into `main`.

## Included data assets

- `data/asia-80-region-monthly-top3-display-policy.json`: validated 80-region monthly Top 3 dataset (80 regions, 240 region-month buckets, 534 actual recommendations; 2026-12 through 2027-02).
- `data/weather-subregions.json`: eight-country, 80-subregion registry used to resolve country and subregion labels.

## Existing runtime modules

The following files already exist on `main` and were confirmed byte-identical to the research branch at the time this package was prepared:

- `assets/js/monthly-top3-app-integration.js`
- `assets/js/monthly-top3-data-loader.js`
- `assets/js/monthly-top3-display-adapter.js`
- `assets/js/monthly-top3-recommendations.js`

Their source paths are intentionally not duplicated here.

## Required production-path adjustment

The current loader default is `./data/asia-80-region-monthly-top3-display-policy.json`. The production page must verify its actual base URL before deciding the final asset location. Do not assume a relative path works from every nested page. The staging package preserves data separately so a later integration can choose an explicit URL without changing existing screens.

## Safety and display rules represented by the dataset

- Tmin <= 0°C vetoes a golf day in all eight countries.
- Forecast snowfall vetoes a golf day in Japan and Korea.
- Missing daily safety evidence cannot qualify a golf day.
- Each subregion-month shows only actual recommendations, from zero to three; no synthetic rows are added.
- Each recommendation represents a five-day / four-night window with three golf days on days 2–4.

## Acceptance gate before any production change

1. Confirm the current `main` head and page base path.
2. Verify both JSON assets parse and contain 80 matching subregions.
3. Run the existing Top 3 unit tests plus a production-path smoke test.
4. Confirm the production UI files are unchanged.
5. Obtain explicit approval before merging or deploying.

This package is a staging copy of validated research-branch assets. It does not authorize a production change.
