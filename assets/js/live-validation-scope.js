// All 80 regional representative points, including all five Okinawa subregions,
// are included in live forecast validation and the Open-Meteo + VC + Foreca workflow.
export const EXCLUDED_OKINAWA_LIVE_VALIDATION_IDS = Object.freeze([]);
export function partitionLiveValidationSubregions(subregions = []) {
  return { included: Array.isArray(subregions) ? [...subregions] : [], excluded: [] };
}
