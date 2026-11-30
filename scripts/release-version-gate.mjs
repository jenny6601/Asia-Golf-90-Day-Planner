import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";

function fail(message) {
  console.error(`RELEASE_GATE_REJECTED: ${message}`);
  process.exitCode = 1;
}

export function evaluateRelease(current, candidate, actualDatasetSha256) {
  const currentSeq = Number(current?.release?.sequence);
  const candidateSeq = Number(candidate?.release?.sequence);
  if (!Number.isInteger(currentSeq) || !Number.isInteger(candidateSeq)) {
    throw new Error("Both current and candidate release sequences must be integers");
  }
  if (!candidate?.release?.id || !candidate?.dataset?.blobSha) {
    throw new Error("Candidate release ID and dataset Git blob SHA are required");
  }
  if (candidate.dataset.sha256 !== actualDatasetSha256) {
    throw new Error("Candidate dataset SHA-256 does not match the actual file");
  }
  if (candidateSeq < currentSeq) {
    throw new Error(`Rollback blocked: candidate sequence ${candidateSeq} is older than current ${currentSeq}`);
  }
  if (candidateSeq === currentSeq) {
    const sameGitBlob = candidate.dataset.blobSha === current.dataset?.gitBlobSha;
    const sameSha256 = current.dataset?.sha256
      ? actualDatasetSha256 === current.dataset.sha256
      : sameGitBlob;
    if (!sameGitBlob || !sameSha256) {
      throw new Error("Same release sequence with different dataset content is blocked");
    }
    return { decision: "NO_OP", reason: "Same release sequence and identical dataset" };
  }
  if (candidateSeq <= currentSeq) {
    throw new Error("Candidate release sequence must advance monotonically");
  }
  return { decision: "ALLOW_CANDIDATE", from: currentSeq, to: candidateSeq };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const [currentPath, candidatePath, datasetPath] = process.argv.slice(2);
    if (!currentPath || !candidatePath || !datasetPath) {
      throw new Error("Usage: node scripts/release-version-gate.mjs <current-manifest.json> <candidate-manifest.json> <dataset.json>");
    }
    const current = JSON.parse(fs.readFileSync(currentPath, "utf8"));
    const candidate = JSON.parse(fs.readFileSync(candidatePath, "utf8"));
    const datasetBytes = fs.readFileSync(datasetPath);
    const actual = crypto.createHash("sha256").update(datasetBytes).digest("hex");
    const result = evaluateRelease(current, candidate, actual);
    console.log(JSON.stringify({ ...result, candidateId: candidate.release.id, datasetSha256: actual }, null, 2));
  } catch (error) {
    fail(error.message);
  }
}
