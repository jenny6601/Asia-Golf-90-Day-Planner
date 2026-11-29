# Asia short-range forecast engine V1

## Purpose
Create a consistent, source-preserving D01-D16 data model for the 80 regional representative points across JP, KR, CN, VN, TH, MY, SG and ID.

## Source handling
- Open-Meteo, Visual Crossing and Foreca values remain separate by provider.
- Provider timestamps are aligned by exact local wall-clock hour; timezone mismatches block merging.
- Missing fields remain null. No zero filling, interpolation, or extending beyond native provider coverage.
- Per-metric min/max/spread are diagnostics of provider agreement only. They are not a blended forecast and are not forecast-skill scores.
- Precipitation amount is retained per source only where already normalized by the collector; cross-provider amount comparisons remain excluded until accumulation windows are confirmed.

## Output
The private audit workflow writes `asia-short-range-engine-v1.json` beside provider artifacts. Each region includes provider coverage and hourly records for D01-D16, with source-level values and agreement diagnostics.

## Safety boundary
- Private workflow artifact only; no public cache or browser delivery.
- Foreca raw data remains private pending redistribution/licence clearance.
- No UI, interaction, production branch, production deployment, or formal forecast-weight changes.
- This V1 is a normalized comparison layer, not automatic weighted fusion.
