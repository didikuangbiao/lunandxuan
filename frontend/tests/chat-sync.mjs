import assert from "node:assert/strict";
import test from "node:test";
import { ChatSync } from "../src/chatSync.ts";
const m = (id, uid=2) => ({id, uid, kind:"text", body:"m"+id, created:id});

test("own send 57 does not skip peer 56 or mark it read", () => {
  const s = new ChatSync();
  s.applyInitial([m(55)], false);
  assert.equal(s.visibleReadId(true,false), 55);
  s.applySent(m(57,1));               // sent before polling peer 56
  assert.equal(s.syncCursor, 55);     // cursor not jumped
  assert.equal(s.visibleReadId(true,false), 55); // 56 not read
  const fresh = s.applyIncremental([m(56), m(57,1)]);
  assert.deepEqual(fresh.map(x=>x.id), [56]);
  assert.deepEqual(s.msgs.map(x=>x.id), [55,56,57]);
  assert.equal(s.visibleReadId(true,false), 57);
  assert.equal(s.visibleReadId(false,false), 57); // history view: no advance beyond seen
});

test("incremental has_more=false does not kill history paging; 203 full paging", () => {
  const all = Array.from({length:203},(_,i)=>m(i+1));
  const s = new ChatSync();
  s.applyInitial(all.slice(-50), true);        // 154..203
  s.applyIncremental([]);                       // poll, has_more=false server-side
  assert.equal(s.historyHasMore, true);
  let guard=0;
  while (s.historyHasMore && guard++<10) {
    const before = s.historyCursor;
    const page = all.filter(x=>x.id<before).slice(-50);
    s.applyHistory(page, page.length && page[0].id>1);
  }
  assert.equal(s.msgs.length, 203);
  assert.equal(s.msgs[0].id, 1);
  assert.equal(new Set(s.msgs.map(x=>x.id)).size, 203);
});

test("readCap: visible own 57 capped at syncCursor 55 until 56 syncs", () => {
  const s = new ChatSync();
  s.applyInitial([m(55)], false);
  s.applySent(m(57, 1));
  assert.equal(s.readCap(57), 55);
  s.applyIncremental([m(56), m(57, 1)]);
  assert.equal(s.readCap(57), 57);
});

test("applyDay replaces view without moving syncCursor; reset restores latest flow", () => {
  const s = new ChatSync();
  s.applyInitial([m(90), m(91)], false);
  s.applyDay([m(10), m(11)], true);
  assert.deepEqual(s.msgs.map(x => x.id), [10, 11]);
  assert.equal(s.historyCursor, 10);
  assert.equal(s.historyHasMore, true);
  assert.equal(s.syncCursor, 91); // live cursor preserved while viewing old day
  s.applyMore([m(12, 1), m(10)]); // duplicate merge ignored, historyHasMore untouched
  assert.deepEqual(s.msgs.map(x => x.id), [10, 11, 12]);
  assert.equal(s.historyHasMore, true);
  s.reset();
  assert.equal(s.msgs.length, 0);
  assert.equal(s.historyHasMore, false);
  s.applyInitial([m(90), m(91), m(92)], false);
  assert.deepEqual(s.msgs.map(x => x.id), [90, 91, 92]);
});
