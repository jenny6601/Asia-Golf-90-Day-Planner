export function restoreSeasonalAuditBatch(report) {
  if (!report || report.requestedRegions !== 80 || !Array.isArray(report.regions) ||
      report.regions.length !== 80) {
    throw new TypeError("previous 80-region seasonal audit artifact is missing or incomplete");
  }
  const ids = report.regions.map(row => row?.region?.id);
  if (ids.some(id => typeof id !== "string" || !id.trim())) {
    throw new TypeError("seasonal audit artifact contains a region without an ID");
  }
  if (new Set(ids).size !== 80) {
    throw new TypeError("seasonal audit artifact contains duplicate region IDs");
  }
  const results = report.regions.map(row => {
    if (!Array.isArray(row.weeklySignals) || !Array.isArray(row.monthlySignals)) {
      throw new TypeError("seasonal audit artifact is missing raw weekly/monthly signals for " + row.region.id);
    }
    return {
      region: row.region,
      status: row.status,
      weeklySignals: row.weeklySignals,
      monthlySignals: row.monthlySignals,
      quality: row.quality ?? {},
      fetchedAt: row.fetchedAt ?? null,
      sourceEvidence: row.sourceEvidence ?? null
    };
  });
  const counts = results.reduce((acc, row) => {
    acc[row.status] = (acc[row.status] ?? 0) + 1;
    return acc;
  }, {});
  return {
    requestedRegions: 80,
    counts,
    status: results.every(row => row.status === "complete") ? "complete" :
      results.some(row => row.status === "complete" || row.status === "partial") ? "partial" : "unavailable",
    results
  };
}
