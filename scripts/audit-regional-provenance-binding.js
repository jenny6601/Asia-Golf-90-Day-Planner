import fs from "node:fs";
import { bindRegionalModelProvenance } from "../assets/js/regional-provenance-binding.js";

const registry = JSON.parse(fs.readFileSync("config/global/weather-subregions.json", "utf8"));
const evidence = JSON.parse(fs.readFileSync(
  "artifacts/b2-13/real-source-publication-evidence-2026-12-01.json", "utf8"
));
const latest = evidence.latestRealAudit;
const regions = registry.countries.flatMap(country =>
  country.subregions.map(region => ({ ...region, countryCode: country.countryCode }))
);
const models = [
  { key: "weekly", id: "ecmwf_ec46", metadata: latest.modelMetadata.ec46 },
  { key: "monthly", id: "ecmwf_seas5", metadata: latest.modelMetadata.seas5 }
];
if (regions.length !== 80 || latest.status !== "complete") {
  throw new Error("Expected the latest complete real-source evidence and exactly 80 registered regions");
}
const lanes = [];
for (const region of regions) {
  for (const model of models) {
    // Synthetic ordering timestamp only: the evidence summary has no per-region timestamps.
    const simulatedRegionalFetchAt = new Date(Date.parse(model.metadata.fetchedAt) + 1000).toISOString();
    const result = bindRegionalModelProvenance({
      regionId: region.id, requestedModel: model.id,
      regionalFetchStatus: "success", regionalFetchedAt: simulatedRegionalFetchAt,
      metadata: model.metadata, auditNow: evidence.policy.auditNow
    });
    lanes.push({
      regionId: region.id, countryCode: region.countryCode, stream: model.key,
      evidenceMode: "synthetic-ordering-simulation", ...result
    });
  }
}
const bound = lanes.filter(row => row.provenanceStatus === "bound-to-request-and-global-model-cycle").length;
const held = lanes.length - bound;
const report = {
  schemaVersion: 1,
  auditId: "B2.13.17-REGIONAL-PROVENANCE-BINDING-SIMULATION",
  status: "complete-simulation-only",
  evidenceType: "synthetic regional-fetch timestamp simulation against latest real global metadata; not a new regional fetch",
  runAt: new Date().toISOString(),
  sourceAudit: {
    runId: latest.runId, artifactId: latest.artifactId,
    artifactSha256: latest.artifactSha256, fetchedAt: latest.runAt
  },
  scope: { regions: 80, countries: registry.countries.length, sourceLanes: 160 },
  results: {
    boundToRequestedModelAndFreshGlobalCycle: bound, reviewRequired: held,
    responseModelEchoFabricated: 0, providerIssuedAtFabricated: 0, publicationEligible: 0
  },
  interpretation: {
    bound: "A successful regional request with the exact requested model can be bound to a matching fresh global model metadata snapshot when the metadata was fetched before the regional response.",
    limitation: "Regional timestamps in this simulation are synthetic. The real audit summary does not include per-region fetch timestamps. No provider responseModel echo or per-region issuedAt is invented.",
    activation: "Simulation-only. No production publication, ranking, 5,920-row read/write, UI connection, or deployment."
  },
  modelMetadata: Object.fromEntries(models.map(model => [model.key, {
    model: model.metadata.model, status: model.metadata.status,
    fetchedAt: model.metadata.fetchedAt,
    modelInitialisedAt: model.metadata.lastRunInitialisationTime,
    modelModifiedAt: model.metadata.lastRunModificationTime,
    modelAvailableAt: model.metadata.lastRunAvailabilityTime
  }])),
  lanes
};
fs.mkdirSync("artifacts/b2-13", { recursive: true });
fs.writeFileSync("artifacts/b2-13/regional-provenance-binding-2026-12-01.json", JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({
  auditId: report.auditId, status: report.status,
  regions: report.scope.regions, sourceLanes: report.scope.sourceLanes,
  bound: report.results.boundToRequestedModelAndFreshGlobalCycle,
  held: report.results.reviewRequired, publicationEligible: report.results.publicationEligible,
  evidenceMode: report.evidenceType,
  output: "artifacts/b2-13/regional-provenance-binding-2026-12-01.json"
}, null, 2));
