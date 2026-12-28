// Round-03 item 3: leaving chat must never mark unseen messages read.
// A delayed incremental response released after exit used to clear the
// unread count (nearBottom() was true with no list element). Also covers
// rapid re-entry, backgrounding, reading history, and first-load failure
// paging recovery. Requires the preview server on 127.0.0.1:8037 with
// disposable data (scripts/preview.py), like the other browser tests.
import { chromium } from "playwright";
import assert from "node:assert/strict";

const browser = await chromium.launch({});
const errors = [];
async function enter(uid) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const p = await context.newPage();
  p.setDefaultTimeout(9000);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto("http://127.0.0.1:8037/demo/" + uid);
  await p.locator("nav").waitFor();
  return p;
}
const unread = (p) =>
  p.evaluate(async () => {
    const r = await fetch("/api/chat?after=2147483647&limit=1", {
      credentials: "include",
    });
    return (await r.json()).unread;
  });
async function waitUnread(p, want, label) {
  const deadline = Date.now() + 12000;
  let got;
  while (Date.now() < deadline) {
    got = await unread(p);
    if (got === want) return;
    await p.waitForTimeout(250);
  }
  assert.fail(`${label}: unread=${got}, want ${want}`);
}
const send = (p, body) =>
  p.evaluate(async (text) => {
    const fd = new FormData();
    fd.append("kind", "text");
    fd.append("body", text);
    fd.append("request_id", crypto.randomUUID());
    const r = await fetch("/api/chat", {
      method: "POST",
      credentials: "include",
      headers: { "X-Home": "1" },
      body: fd,
    });
    if (!r.ok) throw Error("send " + r.status);
    return (await r.json()).id;
  }, body);
async function openChat(p) {
  await p.locator("nav button").filter({ hasText: "聊天" }).click();
  await p.locator(".chat .msgs").waitFor();
}
async function exitChat(p) {
  await p.locator(".chat header button").first().click();
  await p.locator(".chat").waitFor({ state: "detached" });
}
// Hold matching GET /api/chat responses until release() is called.
// The real response is fetched first, so it contains the new message;
// only its delivery to the page is delayed.
function holdChat(p, match) {
  let release;
  const gate = new Promise((r) => (release = r));
  const state = { held: 0, released: false };
  const handler = async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() !== "GET" || !match(url)) return route.continue();
    const response = await route.fetch().catch(() => null);
    state.held++;
    await gate;
    state.released = true;
    try {
      if (response) await route.fulfill({ response });
      else await route.abort();
    } catch {
      /* page aborted the request on unmount: that is the fix working */
    }
  };
  return {
    state,
    async install() {
      await p.route("**/api/chat?*", handler);
    },
    async waitHeld() {
      const deadline = Date.now() + 12000;
      while (!state.held && Date.now() < deadline)
        await p.waitForTimeout(100);
      assert(state.held > 0, "incremental response was never held");
    },
    async release() {
      release();
      await p.unroute("**/api/chat?*", handler).catch(() => {});
    },
  };
}
const isIncremental = (url) =>
  url.searchParams.has("after") &&
  url.searchParams.get("after") !== "2147483647";
const isInitial = (url) =>
  !url.searchParams.has("after") && !url.searchParams.has("before");

try {
  const a = await enter(1);
  const b = await enter(2);

  // Baseline: opening chat and seeing the message clears unread.
  await send(b, "第一条");
  await openChat(a);
  await a.locator(".chat .row").filter({ hasText: "第一条" }).waitFor();
  await waitUnread(a, 0, "seen message clears unread");

  // 1) Delayed incremental released after exit must not mark read.
  let hold = holdChat(a, isIncremental);
  await hold.install();
  await send(b, "第二条未读");
  await hold.waitHeld();
  await exitChat(a);
  await hold.release();
  await a.waitForTimeout(900);
  assert.equal(await unread(a), 1, "exit before delivery keeps unread");
  await openChat(a);
  await a.locator(".chat .row").filter({ hasText: "第二条未读" }).waitFor();
  await waitUnread(a, 0, "actually seeing it clears unread");
  await exitChat(a);

  // 2) Rapid re-entry: initial load delayed, exit again before it lands.
  await send(b, "第三条未读");
  hold = holdChat(a, isInitial);
  await hold.install();
  await openChat(a);
  await hold.waitHeld();
  await exitChat(a);
  await hold.release();
  await a.waitForTimeout(900);
  assert.equal(await unread(a), 1, "rapid re-entry/exit keeps unread");
  await openChat(a);
  await a.locator(".chat .row").filter({ hasText: "第三条未读" }).waitFor();
  await waitUnread(a, 0, "settled entry clears unread");

  // 3) Backgrounded while a response lands: no read until foregrounded
  //    and the message is on screen.
  hold = holdChat(a, isIncremental);
  await hold.install();
  await send(b, "后台消息");
  await hold.waitHeld();
  await a.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => true,
    });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await hold.release();
  await a.waitForTimeout(900);
  assert.equal(await unread(a), 1, "background delivery keeps unread");
  await a.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => false,
    });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await a.locator(".chat .row").filter({ hasText: "后台消息" }).waitFor();
  await waitUnread(a, 0, "foreground + visible clears unread");
  await exitChat(a);

  // 4) Reading old messages: a new arrival below must stay unread until
  //    the user jumps to it.
  for (let i = 0; i < 30; i++) await send(b, "旧消息" + i);
  await openChat(a);
  await a.locator(".chat .row").filter({ hasText: "旧消息29" }).waitFor();
  await waitUnread(a, 0, "history seed read on entry");
  await a.locator(".chat .msgs").evaluate((el) => {
    el.scrollTop = 0;
    el.dispatchEvent(new Event("scroll"));
  });
  await a.waitForTimeout(600);
  await send(b, "看旧时新到");
  await a.locator(".chat .new-below").waitFor();
  await a.waitForTimeout(600);
  assert.equal(await unread(a), 1, "reading history keeps new unread");
  await a.locator(".chat .new-below").click();
  await waitUnread(a, 0, "jump to latest clears unread");
  await exitChat(a);

  // 5) First load fails: polling must retry the initial latest page (not
  //    walk from the oldest), and history paging must recover.
  for (let i = 0; i < 60; i++) await send(b, "分页" + i);
  let failedOnce = false;
  const failInitial = async (route) => {
    const url = new URL(route.request().url());
    if (!failedOnce && route.request().method() === "GET" && isInitial(url)) {
      failedOnce = true;
      return route.fulfill({ status: 500, body: "boom" });
    }
    return route.continue();
  };
  await a.route("**/api/chat?*", failInitial);
  await openChat(a);
  // Latest page must appear via the retry, without walking 50-by-50.
  await a
    .locator(".chat .row")
    .filter({ hasText: "分页59" })
    .waitFor({ timeout: 12000 });
  await a.unroute("**/api/chat?*", failInitial);
  assert(failedOnce, "initial load was forced to fail");
  await waitUnread(a, 0, "recovered first load clears unread");
  // Paging older still works after the failed first load.
  for (let i = 0; i < 6; i++) {
    const first = await a.locator(".chat .row").first().innerText();
    if (first.includes("第一条")) break;
    await a.locator(".chat .msgs").evaluate((el) => {
      el.scrollTop = 0;
      el.dispatchEvent(new Event("scroll"));
    });
    await a.waitForTimeout(700);
  }
  await a
    .locator(".chat .row")
    .filter({ hasText: "第一条" })
    .first()
    .waitFor({ timeout: 6000 });
  await exitChat(a);

  // 6) Own send must not jump over an unsynced peer message: peer 56
  //    exists server-side, the incremental GET is held, own POST 57
  //    succeeds and renders. Unread must stay 1 (56 unseen) until the
  //    held sync lands and both are actually seen, in order, once each.
  await openChat(a);
  await waitUnread(a, 0, "gap scenario baseline read");
  hold = holdChat(a, isIncremental);
  await hold.install();
  await send(b, "被越过的56");
  await hold.waitHeld();
  await a.locator(".chat footer input").fill("自己的57");
  await a.locator(".chat footer .send").click();
  await a.locator(".chat .row").filter({ hasText: "自己的57" }).waitFor();
  await a.waitForTimeout(900);
  assert.equal(await unread(a), 1,
    "own send over unsynced peer message keeps unread 1");
  assert.equal(
    await a.locator(".chat .row").filter({ hasText: "被越过的56" }).count(),
    0, "56 not rendered while sync held");
  await hold.release();
  await a.locator(".chat .row").filter({ hasText: "被越过的56" }).waitFor();
  await waitUnread(a, 0, "seeing 56 and 57 clears unread");
  const order = await a.locator(".chat .row").evaluateAll((rows) =>
    rows.map((r) => r.textContent).filter(
      (t) => t.includes("被越过的56") || t.includes("自己的57")));
  assert.equal(order.length, 2, "56/57 each exactly once: " + order);
  assert(order[0].includes("被越过的56") && order[1].includes("自己的57"),
    "56 before 57: " + order);
  await exitChat(a);

  assert.deepEqual(errors, []);
  console.log(
    "Chat read: delayed-exit, rapid re-entry, background, history, first-load recovery, own-send gap passed",
  );
} finally {
  await browser.close();
}
