import fs from "node:fs";
import assert from "node:assert/strict";
import { bindRegionalModelProvenance } from "../assets/js/regional-provenance-binding.js";

const evidence = JSON.parse(fs.readFileSync(
  "artifacts/b2-13/real-source-publication-evidence-2026-12-01.json", "utf8"
));
const latest = evidence.latestRealAudit;
const models = [
  { key: "weekly", id: "ecmwf_ec46", metadata: latest.modelMetadata.ec46 },
  { key: "monthly", id: "ecmwf_seas5", metadata: latest.modelMetadata.seas5 }
];
assert.equal(latest.status, "complete");
assert.equal(latest.requestedRegions, 80);
assert.equal(latest.regionalEvidence.completeRegions, 80);

const lanes = [];
for (const region of latest.regions ?? []) {
  for (const model of models) {
    const requestedModel = region.modelId?.[model.key] ?? null;
    const result = bindRegionalModelProvenance({
      regionId: region.id,
      requestedModel,
      regionalFetchStatus: region.status === "complete" ? "success" : "failed",
      regionalFetchedAt: region.fetchedAt,
      metadata: model.metadata,
      auditNow: evidence.policy.auditNow
    });
    if (requestedModel !== model.id) {
      result.provenanceStatus = "review-required";
      result.flags.push("regional-requested-model-mismatch");
    }
    lanes.push({
      regionId: region.id,
      countryCode: region.countryCode,
      stream: model.key,
      requestedModel,
      ...result
    });
  }
}
assert.equal(lanes.length, 160);
const bound = lanes.filter(row => row.provenanceStatus === "bound-to-request-and-global-model-cycle").length;
const held = lanes.length - bound;
const report = {
  schemaVersion: 1,
  auditId: "B2.13.17-REGIONAL-PROVENANCE-BINDING",
  status: "complete-audit-only",
  evidenceType: "immutable real 80-region seasonal audit joined to the latest available global model metadata snapshot",
  runAt: new Date().toISOString(),
  sourceAudit: {
    runId: latest.runId,
    artifactId: latest.artifactId,
    artifactSha256: latest.artifactSha256,
    fetchedAt: latest.runAt
  },
  scope: { regions: 80, countries: 8, sourceLanes: 160 },
  results: {
    boundToRequestedModelAndFreshGlobalCycle: bound,
    reviewRequired: held,
    responseModelEchoFabricated: 0,
    providerIssuedAtFabricated: 0,
    publicationEligible: 0
  },
  interpretation: {
    bound: "The regional audit records the exact requested model ID and a successful regional fetch; a matching fresh global metadata snapshot for that model was fetched before the regional response.",
    limitation: "This does not create a provider responseModel echo or per-region issuedAt. The two fields remain null; the evidence chain is explicit and separately timestamped.",
    activation: "Audit-only. No production publication, ranking, 5,920-row read/write, UI connection, or deployment."
  },
  modelMetadata: Object.fromEntries(models.map(model => [model.key, {
    model: model.metadata.model,
    status: model.metadata.status,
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
  auditId: report.auditId,
  status: report.status,
  regions: report.scope.regions,
  sourceLanes: report.scope.sourceLanes,
  bound: report.results.boundToRequestedModelAndFreshGlobalCycle,
  held: report.results.reviewRequired,
  publicationEligible: report.results.publicationEligible,
  output: "artifacts/b2-13/regional-provenance-binding-2026-12-01.json"
}, null, 2));
