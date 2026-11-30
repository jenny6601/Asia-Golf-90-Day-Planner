import test from "node:test";
import assert from "node:assert/strict";
import { evaluateRelease } from "../scripts/release-version-gate.mjs";

const current = { release:{sequence:1,id:"prod-1"}, dataset:{gitBlobSha:"oldblob",sha256:"oldhash"} };
const candidate = { release:{sequence:2,id:"candidate-2"}, dataset:{blobSha:"newblob",sha256:"newhash"} };

test("allows a newer candidate with matching content hash", () => {
  assert.equal(evaluateRelease(current,candidate,"newhash").decision,"ALLOW_CANDIDATE");
});
test("blocks an older candidate", () => {
  assert.throws(() => evaluateRelease({...current,release:{sequence:3}},candidate,"newhash"),/Rollback blocked/);
});
test("same version and same content is a no-op", () => {
  const same={release:{sequence:1,id:"prod-1"},dataset:{blobSha:"oldblob",sha256:"oldhash"}};
  assert.equal(evaluateRelease(current,same,"oldhash").decision,"NO_OP");
});
test("blocks same version with different content", () => {
  const same={release:{sequence:1,id:"prod-1"},dataset:{blobSha:"different",sha256:"newhash"}};
  assert.throws(() => evaluateRelease(current,same,"newhash"),/Same release sequence/);
});
test("blocks checksum mismatch", () => {
  assert.throws(() => evaluateRelease(current,candidate,"tampered"),/SHA-256/);
});
test("requires integer release sequence", () => {
  assert.throws(() => evaluateRelease(current,{...candidate,release:{sequence:"2"}}, "newhash"),/integers/);
});
