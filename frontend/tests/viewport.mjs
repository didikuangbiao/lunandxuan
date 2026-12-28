import assert from "node:assert/strict";
import test from "node:test";
import { chatReserve, keyboardOpen, navReserve } from "../src/viewport.ts";

// Simulated iPhone viewport: layout 844, nav top at 844-14-34-56=740.
test("keyboard closed reserves measured nav occupation once", () => {
  assert.equal(keyboardOpen(844, 844), false);
  assert.equal(navReserve(844, 740), 104);
  assert.equal(chatReserve(844, 844, 844, 740), 104);
});

test("keyboard open clears reserve, no leftover nav gap", () => {
  // Visual viewport shrinks to 508 with the software keyboard.
  assert.equal(keyboardOpen(844, 508), true);
  assert.equal(chatReserve(844, 508, 844, 740), 0);
});

test("small shrink (browser chrome) is not a keyboard", () => {
  assert.equal(keyboardOpen(844, 800), false);
  assert.equal(chatReserve(844, 800, 844, 740), 104);
});

test("missing nav reserves nothing", () => {
  assert.equal(navReserve(844, null), 0);
  assert.equal(chatReserve(844, 844, 844, null), 0);
});

import { captureAnchor, restoredScrollTop } from "../src/viewport.ts";
// 390x844 simulation: keyboard shrinks visual viewport by 335px.
// Message list clientHeight 700 -> 365, scrollHeight unchanged 2000.
test("keyboard open keeps bottom distance 0 (was 268px regression)", () => {
  const before = captureAnchor(2000, 1300, 700); // at bottom
  const top = restoredScrollTop(before, 2000);
  const clamped = Math.min(top, 2000 - 365); // browser clamps scrollTop
  assert.equal(2000 - clamped - 365, 0); // bottom distance stays 0
});
test("keyboard open/close keeps history anchor", () => {
  const before = captureAnchor(2000, 400, 700);
  assert.equal(restoredScrollTop(before, 2000), 400);
  const afterClose = captureAnchor(2000, 400, 365);
  assert.equal(restoredScrollTop(afterClose, 2000), 400);
});
