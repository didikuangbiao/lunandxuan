import assert from "node:assert/strict";
import test from "node:test";
import { SnapshotCache, mergeSnapshot } from "../src/storeMerge.ts";

const diary = (day, uid = 1, body = day) => ({ day, uid, body });
const keep = (id) => ({ id, uid: 1, kind: "voice" });
const letter = (id, due = id * 1000) => ({ id, uid: 1, due, body: "信" + id });
const meta = (complete, floor = null, cursor = null) => ({
  complete,
  floor,
  cursor,
});
const pad = (n) => String(n).padStart(12, "0");

test("sync retains loaded history, fresh wins", () => {
  const loaded = [diary("2026-12-28", 1, "old"), diary("2020-01-01")];
  const fresh = [diary("2026-12-28", 1, "new")];
  const { items } = mergeSnapshot(
    "diaries", fresh, loaded, meta(false, "2026-12-28|98"), new Set(),
  );
  assert.deepEqual(items.map((x) => x.body), ["new", "2020-01-01"]);
});

test("deleted recent record does not resurrect", () => {
  const loaded = [diary("2026-12-28"), diary("2026-12-27")];
  const fresh = [diary("2026-12-27")];
  const { items, deleted } = mergeSnapshot(
    "diaries", fresh, loaded, meta(false, "2026-12-27|98"), new Set(),
  );
  assert.deepEqual(items.map((x) => x.day), ["2026-12-27"]);
  assert.deepEqual(deleted, ["diaries:2026-12-28|1"]);
});

test("deleting the last diary empties the cache (empty snapshot)", () => {
  const cache = new SnapshotCache();
  assert.equal(cache.beginSync(1, []), false); // first sync: no cache yet
  let items = cache.merge("diaries", [diary("2026-12-28")], [], meta(true));
  assert.equal(items.length, 1);
  cache.noteActiveDelete("diaries", "2026-12-28|1");
  assert.equal(cache.beginSync(1, [{ kind: "diaries", key: "2026-12-28|1" }]), true);
  items = cache.merge("diaries", [], items, meta(true));
  assert.deepEqual(items, []); // server 0, client must be 0 too
  assert.equal(cache.cursor("diaries"), null); // complete: nothing earlier
});

test("deleting the earliest diary is not mistaken for history cache", () => {
  const loaded = [diary("2026-12-28"), diary("2026-12-27"), diary("2026-12-26")];
  // Snapshot is complete, so the missing earliest record was deleted,
  // even though it sits below the snapshot floor.
  const { items } = mergeSnapshot(
    "diaries", loaded.slice(0, 2), loaded, meta(true, "2026-12-27|98"), new Set(),
  );
  assert.deepEqual(items.map((x) => x.day), ["2026-12-28", "2026-12-27"]);
});

test("same-day boundary: absent uid1 above floor uid2 was deleted", () => {
  const loaded = [diary("2026-12-28", 1), diary("2026-12-28", 2), diary("2026-12-20", 1)];
  const fresh = [diary("2026-12-28", 2)];
  const { items } = mergeSnapshot(
    "diaries", fresh, loaded, meta(false, "2026-12-28|97"), new Set(),
  );
  assert.deepEqual(
    items.map((x) => x.day + "|" + x.uid),
    ["2026-12-28|2", "2026-12-20|1"], // older page retained, deleted gone
  );
});

test("300+ records: earlier pages survive, deletions apply precisely", () => {
  const cache = new SnapshotCache();
  cache.beginSync(1, []);
  const all = Array.from({ length: 305 }, (_, i) => keep(305 - i)); // 305..1
  let items = cache.merge(
    "keepsakes", all.slice(0, 300), [], meta(false, pad(6), "6"),
  );
  assert.equal(cache.cursor("keepsakes"), "6");
  // Load the earlier page (ids 5..1), as loadEarlier would.
  const page = cache.mergeEarlier("keepsakes", items, all.slice(300));
  items = page.items;
  cache.setCursor("keepsakes", null);
  assert.equal(items.length, 305);
  // Other device deletes the earliest loaded voice (below the floor):
  // deletion info removes exactly it, earlier page otherwise intact.
  cache.beginSync(1, [{ kind: "keepsakes", key: "1" }]);
  items = cache.merge(
    "keepsakes", all.slice(0, 300), items, meta(false, pad(6), "6"),
  );
  assert.equal(items.length, 304);
  assert.ok(!items.some((k) => k.id === 1));
  assert.deepEqual(items.slice(-4).map((k) => k.id), [5, 4, 3, 2]);
  // Other device deletes a record inside the snapshot window; the
  // snapshot backfills id5 and the earlier page must not duplicate.
  cache.beginSync(1, [
    { kind: "keepsakes", key: "1" },
    { kind: "keepsakes", key: "305" },
  ]);
  items = cache.merge(
    "keepsakes", all.slice(1, 301), items, meta(false, pad(5), "5"),
  );
  assert.equal(items.length, 303);
  assert.ok(!items.some((k) => k.id === 305));
  assert.equal(new Set(items.map((k) => k.id)).size, items.length);
});

test("recalled letter and deleted voice use typed cache keys", () => {
  const cache = new SnapshotCache();
  cache.beginSync(1, []);
  let letters = cache.merge("letters", [letter(7), letter(6)], [], meta(true));
  let voices = cache.merge("keepsakes", [keep(7)], [], meta(true));
  let diaries = cache.merge("diaries", [diary("2026-12-28", 1)], [], meta(true));
  // Letter 7 recalled on the other device; keepsake 7 and the diary
  // sharing key shapes with other kinds must be unaffected.
  cache.beginSync(1, [
    { kind: "letters", key: "7" },
    { kind: "moods", key: "2026-12-28|1" },
  ]);
  letters = cache.merge("letters", [letter(6)], letters, meta(true));
  voices = cache.merge("keepsakes", [keep(7)], voices, meta(true));
  diaries = cache.merge("diaries", [diary("2026-12-28", 1)], diaries, meta(true));
  assert.deepEqual(letters.map((l) => l.id), [6]);
  assert.deepEqual(voices.map((k) => k.id), [7]);
  assert.equal(diaries.length, 1);
  // Active voice deletion: an in-flight earlier page cannot resurrect it.
  cache.noteActiveDelete("keepsakes", "7");
  const page = cache.mergeEarlier("keepsakes", [], [keep(7), keep(3)]);
  assert.deepEqual(page.items.map((k) => k.id), [3]);
  cache.beginSync(1, [{ kind: "keepsakes", key: "7" }]);
  voices = cache.merge("keepsakes", [], voices, meta(true));
  assert.deepEqual(voices, []);
});

test("account switch isolates cache, cursors and deletions", () => {
  const cache = new SnapshotCache();
  cache.beginSync(1, []);
  let items = cache.merge(
    "keepsakes", [keep(9)], [], meta(false, pad(9), "9"),
  );
  cache.noteActiveDelete("keepsakes", "9");
  assert.equal(cache.beginSync(2, []), false); // different account
  items = cache.merge("keepsakes", [keep(4)], [], meta(true));
  assert.deepEqual(items.map((k) => k.id), [4]); // no leak from account 1
  assert.equal(cache.cursor("keepsakes"), null);
  assert.equal(cache.isDeleted("keepsakes", "9"), false);
  // Same account again keeps merging.
  assert.equal(cache.beginSync(2, []), true);
});

test("cursor follows snapshot boundary until earlier pages load", () => {
  const cache = new SnapshotCache();
  cache.beginSync(1, []);
  cache.merge("questions", [{ id: 50 }], [], meta(false, pad(50), "50"));
  assert.equal(cache.cursor("questions"), "50");
  cache.beginSync(1, []);
  cache.merge("questions", [{ id: 60 }], [{ id: 50 }], meta(false, pad(40), "40"));
  assert.equal(cache.cursor("questions"), "40"); // boundary moved, not loaded yet
  cache.setCursor("questions", "30"); // earlier page fetched
  cache.beginSync(1, []);
  cache.merge("questions", [{ id: 70 }], [{ id: 60 }], meta(false, pad(45), "45"));
  assert.equal(cache.cursor("questions"), "30"); // paging position kept
});

test("earlier pages: mid-batch failure commits nothing, retry no miss/dup", async () => {
  const { stageEarlierPages } = await import("../src/storeMerge.ts");
  const cache = new SnapshotCache();
  cache.beginSync(1, []);
  cache.merge("diaries", [], [], meta(false, null, "d0"));
  cache.merge("moods", [], [], meta(false, null, "m0"));
  const calls = { diaries: 0, moods: 0 };
  let failMoods = true;
  const fetchPage = async (kind, cursor) => {
    calls[kind]++;
    if (kind === "moods" && failMoods) throw Error("offline");
    return kind === "diaries"
      ? { items: [{ day: "2025-12-31", uid: 1 }], next_cursor: null }
      : { items: [{ day: "2025-12-31", uid: 1, weather: 1 }], next_cursor: null };
  };
  await assert.rejects(
    stageEarlierPages(cache, ["diaries", "moods"], fetchPage));
  // Nothing committed: cursors untouched, so retry refetches both.
  assert.equal(cache.cursor("diaries"), "d0");
  assert.equal(cache.cursor("moods"), "m0");
  failMoods = false;
  const staged = await stageEarlierPages(cache, ["diaries", "moods"], fetchPage);
  assert.equal(calls.diaries, 2);
  assert.equal(calls.moods, 2);
  let diaries = [], moods = [];
  diaries = cache.mergeEarlier("diaries", diaries, staged.get("diaries").items).items;
  moods = cache.mergeEarlier("moods", moods, staged.get("moods").items).items;
  cache.commitEarlier(staged);
  assert.equal(diaries.length, 1);
  assert.equal(moods.length, 1);
  assert.equal(cache.cursor("diaries"), null);
  assert.equal(cache.cursor("moods"), null);
});

test("earlier pages: 305 cross-day diaries page without miss or dup", async () => {
  const { stageEarlierPages } = await import("../src/storeMerge.ts");
  const cache = new SnapshotCache();
  cache.beginSync(1, []);
  const all = Array.from({ length: 305 }, (_, i) => {
    const d = new Date(Date.UTC(2025, 0, 1 + i));
    return { day: d.toISOString().slice(0, 10), uid: 1 };
  }).reverse(); // newest first, like the server
  cache.merge("diaries", all.slice(0, 5), [], meta(false, null, "5"));
  let loaded = all.slice(0, 5);
  const fetchPage = async (kind, cursor) => {
    const start = Number(cursor);
    const items = all.slice(start, start + 100);
    return { items, next_cursor: start + 100 < all.length ? String(start + 100) : null };
  };
  let guard = 0;
  while (cache.cursor("diaries") !== null && guard++ < 10) {
    const staged = await stageEarlierPages(cache, ["diaries"], fetchPage);
    loaded = cache.mergeEarlier("diaries", loaded, staged.get("diaries").items).items;
    cache.commitEarlier(staged);
  }
  assert.equal(loaded.length, 305);
  assert.equal(new Set(loaded.map((d) => d.day)).size, 305);
});
