import assert from "node:assert/strict";
import test from "node:test";
import {
  SubmissionIds,
  fingerprintFormData,
  fingerprintJson,
} from "../src/submission.ts";

const wav = (fill) => {
  const bytes = new Uint8Array(108).fill(fill);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  return new File([bytes], "voice.wav", { type: "audio/wav" });
};
const form = (file, body = "") => {
  const data = new FormData();
  data.set("kind", "voice");
  data.set("body", body);
  data.set("spot", "沙发");
  if (file) data.set("file", file);
  return data;
};

test("FormData fingerprint hashes content, not name+size", async () => {
  const a = await fingerprintFormData("keepsakes", form(wav(1)));
  const b = await fingerprintFormData("keepsakes", form(wav(2)));
  const again = await fingerprintFormData("keepsakes", form(wav(1)));
  assert.notEqual(a, b); // same name, same length, different recording
  assert.equal(a, again); // identical snapshot retries reuse the id
  // Editing any field is a new snapshot; request_id itself is excluded.
  const edited = form(wav(1), "改过的");
  assert.notEqual(a, await fingerprintFormData("keepsakes", edited));
  const withId = form(wav(1));
  withId.set("request_id", "voice-snap-0001");
  assert.equal(a, await fingerprintFormData("keepsakes", withId));
  // A different endpoint is a different submission.
  assert.notEqual(a, await fingerprintFormData("chat", form(wav(1))));
});

test("JSON fingerprint is canonical and excludes request_id", async () => {
  const a = await fingerprintJson("rps", { choice: 0, request_id: "x" });
  const b = await fingerprintJson("rps", { request_id: "y", choice: 0 });
  const c = await fingerprintJson("rps", { choice: 1 });
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test("snapshot ids: retry reuses, change renews, success clears", async () => {
  const ids = new SubmissionIds();
  const first = await fingerprintFormData("keepsakes", form(wav(1)));
  const second = await fingerprintFormData("keepsakes", form(wav(2)));
  const id1 = ids.assign(first);
  assert.equal(ids.assign(first), id1); // lost response, exact retry
  const id2 = ids.assign(second); // re-recorded: new snapshot, new id
  assert.notEqual(id2, id1);
  ids.confirm(first, id1);
  assert.notEqual(ids.assign(first), id1); // deliberate identical re-send
});

test("explicit draft id is rebound when content changes", async () => {
  const ids = new SubmissionIds();
  const before = await fingerprintJson("capsule", { body: "a", due: 1 });
  const after = await fingerprintJson("capsule", { body: "b", due: 1 });
  assert.equal(ids.assign(before, "draft-00000001"), "draft-00000001");
  // Draft edited after a lost response: the stale explicit id must not
  // be reused for different content, and retrying the edit reuses the
  // replacement id even though the caller still passes the old one.
  const replacement = ids.assign(after, "draft-00000001");
  assert.notEqual(replacement, "draft-00000001");
  assert.equal(ids.assign(after, "draft-00000001"), replacement);
});

test("409 release lets the kept draft resubmit under a fresh id", async () => {
  const ids = new SubmissionIds();
  const fp = await fingerprintFormData("keepsakes", form(wav(3)));
  const id = ids.assign(fp);
  ids.release(fp, id);
  assert.notEqual(ids.assign(fp), id);
});
