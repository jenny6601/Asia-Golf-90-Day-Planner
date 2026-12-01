import { mkdir, writeFile } from "node:fs/promises";
import { fetchBothModelMetadata } from "../assets/js/open-meteo-model-metadata.js";

const runAt = new Date().toISOString();
const report = {
  schemaVersion: 1,
  auditId: "B2.13.16-GLOBAL-EC46-SEAS5-METADATA-RETRY",
  runAt,
  scope: ["ecmwf_ec46", "ecmwf_seas5"],
  maxAttemptsPerEndpoint: 3,
  retryDelaysMs: [500, 1000],
  metadata: null,
  interpretation: {
    unavailableMeans: "review-required",
    staleCycleFallback: false,
    regionalRefetchPerformed: false,
    productionPublicationEnabled: false,
    uiConnected: false
  }
};

try {
  report.metadata = await fetchBothModelMetadata({
    maxAttempts: 3,
    delaysMs: [500, 1000],
    timeoutMs: 10000
  });
  report.status = report.metadata.status;
} catch (error) {
  report.status = "failed";
  report.error = error instanceof Error ? error.message : String(error);
}
await mkdir(new URL("../artifacts/b2-13/", import.meta.url), { recursive: true });
await writeFile(
  new URL("../artifacts/b2-13/global-model-metadata-retry-2026-12-01.json", import.meta.url),
  JSON.stringify(report, null, 2) + "\n"
);
console.log(JSON.stringify({
  auditId: report.auditId,
  status: report.status,
  ec46: report.metadata?.ec46?.status ?? "failed",
  ec46Attempts: report.metadata?.ec46?.attemptCount ?? 0,
  seas5: report.metadata?.seas5?.status ?? "failed",
  seas5Attempts: report.metadata?.seas5?.attemptCount ?? 0,
  fallbackUsed: report.metadata?.fallbackUsed ?? false,
  output: "artifacts/b2-13/global-model-metadata-retry-2026-12-01.json"
}, null, 2));
if (report.status !== "available") process.exitCode = 1;
