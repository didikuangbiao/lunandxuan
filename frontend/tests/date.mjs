import { test } from "node:test";
import assert from "node:assert/strict";
import { grid, shift, dayOf, display } from "../src/date.ts";
test("北京时间跨年", () => {
  const n = Date.parse("2026-12-31T16:00Z") / 1000;
  assert.equal(dayOf(n - 1), "2026-12-31");
  assert.equal(display(n), "2027-01-01 00:00");
});
test("月末及闰年", () => {
  assert.equal(shift("2024-02-29", 12), "2025-02-28");
  assert.equal(shift("2024-01-31", 1), "2024-02-29");
  assert.equal(grid("2024-02").at(-1), "2024-02-29");
  assert.equal(grid("2024-01")[0], "2024-01-01");
});
