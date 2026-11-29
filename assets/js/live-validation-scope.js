// Live forecast verification scope. Okinawa remains in the 80-region static
// climatology registry, but its five subregions are excluded from live checks.
export const EXCLUDED_OKINAWA_LIVE_VALIDATION_IDS = Object.freeze([
  "JP-OKI-MAIN-NORTH",
  "JP-OKI-MAIN-CENTRAL",
  "JP-OKI-MAIN-SOUTH",
  "JP-OKI-OUTER-ISLANDS",
  "JP-OKI-YAEYAMA"
]);
const excluded = new Set(EXCLUDED_OKINAWA_LIVE_VALIDATION_IDS);
export function partitionLiveValidationSubregions(subregions = []) {
  const included = [], excludedByScope = [];
  for (const region of Array.isArray(subregions) ? subregions : []) {
    (excluded.has(region?.id) ? excludedByScope : included).push(region);
  }
  return { included, excluded: excludedByScope };
}
