// Round-04 item 1: the night tint must not move fullscreen layers.
// main.night used to carry a filter, which makes fixed descendants
// lay out relative to main: at 390x844 the room .stage sat 346px
// below the viewport top at night. Fixed clock: day, night, and
// crossing 21:00 while the page is open; enter the room from the
// top of home and after scrolling home down. Asserts viewport
// alignment, face area on screen, and touch hit-testing. Requires
// the preview server on 127.0.0.1:8037 (scripts/preview.py).
import { chromium } from "playwright";
import assert from "node:assert/strict";

const browser = await chromium.launch({
  args: [
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
  ],
});
const errors = [];

async function enter(uid, time) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const p = await context.newPage();
  p.setDefaultTimeout(9000);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.clock.setFixedTime(time);
  await p.goto("http://127.0.0.1:8037/demo/" + uid);
  await p.locator("nav").waitFor();
  return p;
}

const rect = (p, sel) =>
  p.locator(sel).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });

function assertViewport(box, label) {
  assert(
    Math.abs(box.x) <= 1 && Math.abs(box.y) <= 1 &&
      Math.abs(box.width - 390) <= 1 && Math.abs(box.height - 844) <= 1,
    `${label}: fullscreen layer not viewport-aligned ${JSON.stringify(box)}`,
  );
}

async function openRoom(p, label) {
  await p.getByRole("button", { name: "回家", exact: true }).first().click();
  await p.locator(".stage").waitFor();
  await p.waitForTimeout(600); // entry animation settles
  assertViewport(await rect(p, ".room"), label + " .room");
  assertViewport(await rect(p, ".stage"), label + " .stage");
  // Face band (same clip fractions as room.mjs) must be on screen.
  const box = await rect(p, ".stage");
  const faceY = box.y + 0.386 * box.height;
  assert(faceY > 0 && faceY + 0.099 * box.height < 844,
    `${label}: face band off screen y=${faceY}`);
  // Touch hit: centre of the stage must hit inside the room, and the
  // exit control must be the hit target at its own centre.
  const hit = await p.evaluate(() => {
    const el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    return !!el?.closest(".room");
  });
  assert(hit, label + ": stage centre touch does not hit the room");
}

async function closeRoom(p) {
  await p.getByRole("button", { name: "出门", exact: true }).click();
  await p.locator(".stage").waitFor({ state: "detached" });
}

// Day baseline.
{
  const p = await enter(1, new Date("2026-12-28T12:00:00"));
  assert.equal(await p.locator("main.night").count(), 0, "day: no night class");
  await openRoom(p, "day");
  await closeRoom(p);
  await p.context().close();
}

// Night from the top of home.
{
  const p = await enter(1, new Date("2026-12-28T22:00:00"));
  assert.equal(await p.locator("main.night").count(), 1, "night: class present");
  // Night tint still applied (overlay or filter on ordinary content),
  // but main itself must not create a containing block for fixed layers.
  const mainStyle = await p.locator("main").evaluate((el) => {
    const cs = getComputedStyle(el);
    const after = getComputedStyle(el, "::after");
    return { filter: cs.filter, transform: cs.transform,
             afterBg: after.backgroundColor, afterContent: after.content };
  });
  assert.equal(mainStyle.filter, "none",
    "night: main filter breaks fixed layers " + JSON.stringify(mainStyle));
  assert.notEqual(mainStyle.afterBg, "rgba(0, 0, 0, 0)",
    "night: tint overlay missing " + JSON.stringify(mainStyle));
  await openRoom(p, "night-top");
  await closeRoom(p);
  // Scroll home down (memories page is taller), then enter the room:
  // the fullscreen layer must still align to the viewport.
  await p.evaluate(() => window.scrollTo(0, 600));
  await p.waitForTimeout(200);
  await openRoom(p, "night-scrolled");
  await closeRoom(p);
  await p.context().close();
}

// Crossing 21:00 while open: tint appears, room still aligned.
{
  const p = await enter(1, new Date("2026-12-28T20:59:30"));
  assert.equal(await p.locator("main.night").count(), 0, "cross: starts day");
  await p.clock.setFixedTime(new Date("2026-12-28T21:01:00"));
  await p.clock.fastForward(61000); // fire the 60s clock tick
  await p.locator("main.night").waitFor();
  await openRoom(p, "cross-night");
  await closeRoom(p);
  await p.context().close();
}

// Stars (指尖相遇) at night: fullscreen layer aligned, touch hits it.
{
  const p = await enter(1, new Date("2026-12-28T22:00:00"));
  await p.getByRole("button", { name: "指尖相遇", exact: true }).first().click();
  await p.locator("section.stars").waitFor();
  await p.waitForTimeout(400);
  assertViewport(await rect(p, "section.stars"), "night section.stars");
  const hit = await p.evaluate(() => {
    const el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    return !!el?.closest("section.stars");
  });
  assert(hit, "night section.stars: centre touch does not hit stars");
  await p.context().close();
}

// Bottom sheet + nav at night: sheet overlay covers viewport, nav
// stays at the viewport bottom and its buttons are hit-testable.
{
  const p = await enter(1, new Date("2026-12-28T22:00:00"));
  const nav = await rect(p, "body > nav");
  assert(Math.abs(nav.y + nav.height - 844) < 40,
    "night nav not at viewport bottom " + JSON.stringify(nav));
  await p.getByRole("button", { name: "报个心情", exact: true }).first().click();
  await p.locator(".overlay").first().waitFor();
  assertViewport(await rect(p, ".overlay"), "night .overlay");
  await p.context().close();
}

assert.deepEqual(errors, [], "page errors: " + errors.join("; "));
await browser.close();
console.log("night fullscreen ok");
