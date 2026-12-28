import assert from "node:assert/strict";
import test from "node:test";
import { RecorderSession } from "../src/recorderSession.ts";
const fakeStream=()=>{let stopped=0;return{stopped:()=>stopped,getTracks:()=>[ {stop:()=>stopped++} ]};};
test("release before permission returns: late stream released, no record", async () => {
  const s=new RecorderSession(); const id=s.begin();
  let resolve; const pending=new Promise(r=>resolve=r);
  s.invalidate(); // pointerup while permission pending
  const stream=fakeStream(); resolve(stream);
  assert.equal(s.settle(id, await pending), null);
  assert.equal(stream.stopped(),1);
});
test("cancel/hide/mode/unmount invalidate; new session independent", () => {
  const s=new RecorderSession(); const a=s.begin(); s.invalidate();
  assert.equal(s.isLive(a),false);
  const b=s.begin(); assert.equal(s.isLive(b),true); assert.equal(s.isLive(a),false);
  const stream=fakeStream(); assert.equal(s.settle(b,stream),stream); assert.equal(stream.stopped(),0);
});
