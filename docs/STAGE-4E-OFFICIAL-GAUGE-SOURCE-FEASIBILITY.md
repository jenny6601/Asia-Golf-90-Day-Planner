# Stage 4-E — official national gauge data source feasibility

## Objective
Replace incomplete or geographically weak GHCN-Daily candidates with national meteorological/hydrological station observations where legally and technically available. The scope remains exactly the project's eight countries.

## Priority findings

| Country | Official source | Access status | Stage 4-E decision |
|---|---|---|---|
| Japan | JMA Past Weather Data Download | Public CSV interface | High-priority station/day-boundary review |
| South Korea | KMA ASOS / Open MET Data Portal | API key / portal access | High-priority for Seoul and Jeju |
| China | CMA / CMDC | Controlled or agreement access | Request terms before use |
| Vietnam | VNMHA data center | Formal request; fee-based | Keep as a later acquisition route |
| Thailand | TMD | Historical daily data fee-based | Request Bangkok station and cutoff details |
| Malaysia | MET Malaysia / DID | Formal request; fees may apply | DID network may provide long history; MET Malaysia daily product states 08:00–08:00 MST |
| Singapore | MSS / NEA Historical Daily Records | Public monthly historical records | High-priority; station continuity changes around 2009 need review |
| Indonesia | BMKG Data Online | Older data restricted/request-based | High-priority formal request for Bali; do not assume open historical API |

## Critical observations
1. **Singapore** is the strongest immediate public-data candidate: the official portal publishes historical daily records, but station coverage varies and manual observations were gradually replaced by automated instruments from 2009.
2. **Japan** provides an official historical daily CSV interface. Use station metadata and inhomogeneity flags; avoid automated high-frequency scraping.
3. **South Korea** has ASOS daily observations with long historical coverage, but access requires an API key or portal retrieval. KMA documents daily data and a file-set path for longer periods.
4. **Malaysia** is particularly useful for daily-boundary research: MET Malaysia lists a daily rainfall product defined as 08:00-08:00 Malaysian Standard Time. DID has a separate long-term hydrological station network and formal data application process.
5. **Thailand** charges for historical daily station data. The TMD page lists daily station/year pricing; request station availability and daily accumulation definition before acquiring.
6. **Indonesia** BMKG's online climate-data portal restricts historical access to the most recent two years and requires login/quotas. Older observations require a formal request; the open-data catalogue is not a 30-year station observation archive.
7. **Vietnam** VNMHA states station records generally begin from 1977 and can be provided daily or subdaily on request, subject to fees.
8. **China** national daily station precipitation records may require agreement or authorized access. Do not ingest or redistribute without written terms.

## Pilot acquisition order
- First: Singapore NEA daily records and Japan JMA daily station data, because public historical interfaces are documented.
- Second: KMA ASOS for Seoul and Jeju, after obtaining/confirming API access and station daily definitions.
- Third: formal access feasibility for Bali BMKG and Bangkok TMD.
- Keep China, Vietnam and Malaysia in the source register for later expansion across the 79 regions.

## Required metadata for every received station
- Station identifier and official name
- Latitude, longitude and elevation
- Operational start/end dates and station relocation history
- Daily PRCP variable name, unit and trace-rain convention
- Quality-control and missing-value flags
- Daily accumulation cutoff, timezone and whether the timestamp denotes start or end of the accumulation period
- Data license, fee and permitted storage/redistribution/derivative use

## Guardrails
No automated scraping of authenticated portals, no bypassing access controls, no paid purchase or data request submitted without explicit approval, no data ingestion, no station approval and no forecast-engine correction. All findings are source-feasibility research only.
