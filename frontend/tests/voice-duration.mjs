import assert from "node:assert/strict";
import test from "node:test";
import {
  HistoryDurations, VoiceTimer, resolveDurationMs,
  voiceBars, voiceLabel, voiceSeconds, voiceWidth,
} from "../src/voiceDuration.ts";
import { ChatSync } from "../src/chatSync.ts";

test("seconds: ceil, positive under 1s shows 1, unknown placeholder", () => {
  assert.equal(voiceSeconds(1), 1);
  assert.equal(voiceSeconds(999), 1);
  assert.equal(voiceSeconds(1000), 1);
  assert.equal(voiceSeconds(1001), 2);
  assert.equal(voiceSeconds(12000), 12);
  assert.equal(voiceSeconds(60000), 60);
  assert.equal(voiceSeconds(null), null);
  assert.equal(voiceSeconds(undefined), null);
  assert.equal(voiceSeconds(0), null);
  assert.equal(voiceLabel(3000), "3″");
  assert.equal(voiceLabel(null), "—″");
});

test("waveform tiers and width bounds, narrow-safe", () => {
  assert.ok(voiceBars(3000).length < voiceBars(12000).length);
  assert.ok(voiceBars(12000).length <= voiceBars(60000).length);
  assert.ok(voiceBars(null).length >= 4);
  for (const ms of [null, 1, 1000, 3000, 12000, 60000]) {
    const w = voiceWidth(ms);
    assert.ok(w >= 88 && w <= 200, `width ${w} for ${ms}`);
    assert.ok(voiceBars(ms).every((h) => h >= 4 && h <= 20));
  }
  assert.ok(voiceWidth(1000) < voiceWidth(12000));
  assert.ok(voiceWidth(12000) < voiceWidth(60000));
});

test("timer counts only from recorder start, freezes on stop, clamps 60s", () => {
  const t = new VoiceTimer();
  assert.equal(t.freeze(5000), null, "never started");
  t.start(1000); // MediaRecorder onstart, after permission wait
  assert.equal(t.freeze(4000), 3000);
  assert.equal(t.freeze(9000), 3000, "frozen value does not drift");
  const t2 = new VoiceTimer();
  t2.start(0);
  assert.equal(t2.freeze(120000), 60000);
  const t3 = new VoiceTimer();
  t3.start(100);
  assert.equal(t3.freeze(100), 1, "positive minimum 1ms");
});

test("metadata first; zero/infinite/missing metadata falls back to decode", async () => {
  let decoded = 0;
  const decode = async () => { decoded++; return 12000; };
  assert.equal(await resolveDurationMs({ metadata: async () => 3000, decode }), 3000);
  assert.equal(decoded, 0, "finite metadata must not download for decode");
  for (const bad of [0, Infinity, NaN, null]) {
    assert.equal(await resolveDurationMs({ metadata: async () => bad, decode }), 12000);
  }
  assert.equal(await resolveDurationMs({
    metadata: async () => { throw Error("no metadata"); }, decode,
  }), 12000);
  assert.equal(await resolveDurationMs({
    metadata: async () => null,
    decode: async () => { throw Error("corrupt"); },
  }), null, "corrupt audio yields no fabricated duration");
});

test("ChatSync carries duration_ms, explicit update, no dup, read untouched", () => {
  const s = new ChatSync();
  s.applyInitial([{ id: 5, uid: 2, kind: "voice", body: "", created: 5 }], false);
  s.readUpTo = 5;
  assert.equal(s.setDuration(5, 3000), true);
  assert.equal(s.msgs[0].duration_ms, 3000);
  assert.equal(s.msgs.length, 1);
  assert.equal(s.readUpTo, 5);
  assert.equal(s.syncCursor, 5);
  // A later page carrying the stored value fills a missing one, once.
  const s2 = new ChatSync();
  s2.applyInitial([{ id: 5, uid: 2, kind: "voice", body: "", created: 5 }], false);
  const fresh = s2.applyIncremental([
    { id: 5, uid: 2, kind: "voice", body: "", created: 5, duration_ms: 12000 },
    { id: 6, uid: 2, kind: "voice", body: "", created: 6, duration_ms: 1000 },
  ]);
  assert.deepEqual(fresh.map((m) => m.id), [6], "no duplicate insert");
  assert.equal(s2.msgs[0].duration_ms, 12000);
  assert.equal(s2.msgs[1].duration_ms, 1000);
});

const tick = () => new Promise((r) => setTimeout(r, 0));

test("history resolver: max 2 concurrent, dedupe by account+id, cache", async () => {
  let active = 0, peak = 0;
  const calls = [];
  const gates = new Map();
  const load = (id) => {
    calls.push(id); active++; peak = Math.max(peak, active);
    return new Promise((res) => gates.set(id, () => { active--; res(id * 1000); }));
  };
  const got = [];
  const h = new HistoryDurations(1, load, (id, ms) => got.push([id, ms]));
  for (const id of [1, 2, 3, 4, 1, 2]) h.enqueue(id);
  await tick();
  assert.equal(peak, 2);
  assert.deepEqual(calls, [1, 2], "queued beyond 2, duplicates ignored");
  gates.get(1)(); await tick(); await tick();
  assert.deepEqual(calls, [1, 2, 3]);
  gates.get(2)(); gates.get(3)(); await tick(); await tick();
  gates.get(4)(); await tick(); await tick();
  assert.deepEqual(got.sort(), [[1, 1000], [2, 2000], [3, 3000], [4, 4000]]);
  assert.equal(h.enqueue(1), false, "cached result not reloaded");
  assert.equal(h.cached(1), 1000);
  // Same message id under the other account is a different cache key,
  // but the shared cache still serves it without a new load per account
  // only when that account resolved it; a fresh account loads its own.
  const h2 = new HistoryDurations(2, load, () => {});
  assert.equal(h2.cached(1), null);
  h.dispose(); h2.dispose();
});

test("history resolver: offscreen cancels queued, dispose drops late results", async () => {
  const calls = [];
  const gates = new Map();
  const signals = new Map();
  const load = (id, signal) => {
    calls.push(id); signals.set(id, signal);
    return new Promise((res) => gates.set(id, () => res(3000)));
  };
  const got = [];
  const h = new HistoryDurations(1, load, (id, ms) => got.push([id, ms]));
  h.enqueue(10); h.enqueue(11); h.enqueue(12);
  await tick();
  h.cancelQueued(12); // scrolled offscreen before starting
  gates.get(10)(); await tick(); await tick();
  assert.deepEqual(calls, [10, 11], "cancelled queued task never loads");
  h.dispose(); // exit / account switch
  assert.equal(signals.get(11).aborted, true);
  gates.get(11)(); await tick(); await tick();
  assert.deepEqual(got, [[10, 3000]], "late result after dispose is discarded");
  assert.equal(h.enqueue(13), false, "disposed resolver takes no work");
});

test("history resolver: failure keeps placeholder, finite cooled retries", async () => {
  let now = 100000;
  let attempts = 0;
  const load = async () => { attempts++; return null; };
  const h = new HistoryDurations(1, load, () => assert.fail("no result"), () => now);
  assert.equal(h.enqueue(20), true);
  await tick(); await tick();
  assert.equal(attempts, 1);
  assert.equal(h.enqueue(20), false, "cooldown blocks immediate retry");
  now += 11000;
  assert.equal(h.enqueue(20), true, "re-entering view after cooldown retries");
  await tick(); await tick();
  now += 11000; h.enqueue(20); await tick(); await tick();
  now += 11000;
  assert.equal(h.enqueue(20), false, "attempts are finite");
  assert.equal(attempts, 3);
  h.dispose();
});
