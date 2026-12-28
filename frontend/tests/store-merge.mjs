import assert from "node:assert/strict";
import test from "node:test";
import { mergeList, noteDeletions } from "../src/storeMerge.ts";
const key=x=>x.k;
test("sync retains loaded history, fresh wins",()=>{
  const loaded=[{k:"2026-12-28|1",v:1},{k:"2020-01-01|1",v:2}];
  const fresh=[{k:"2026-12-28|1",v:9}];
  const tomb=new Set(); noteDeletions(loaded,fresh,key,"2026-12-28|1",tomb);
  assert.deepEqual(mergeList(fresh,loaded,key,tomb).map(x=>x.v),[9,2]);
});
test("deleted recent record does not resurrect",()=>{
  const loaded=[{k:"2026-12-28|1"},{k:"2026-12-27|1"}];
  const fresh=[{k:"2026-12-27|1"}];
  const tomb=new Set(); noteDeletions(loaded,fresh,key,"2026-12-27|1",tomb);
  assert.deepEqual(mergeList(fresh,loaded,key,tomb).map(x=>x.k),["2026-12-27|1"]);
});
