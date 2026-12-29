// Chat themes rework (functional): appearance dialog must be truly
// operable above the bottom nav (teleported overlay, inert
// background, focus trap, Esc/cancel/use/close), messages hidden
// behind the panel must not be marked read, theme switches keep
// the reading position, and the same account syncs its saved theme
// across already-open pages without interrupting a preview.
// Requires the preview server on 127.0.0.1:8037 (scripts/preview.py).
import { chromium } from "playwright";
import assert from "node:assert/strict";

const browser = await chromium.launch({});
const TAG = "主题" + Date.now().toString(36); // unique seed per run
const errors = [];
const contexts = [];
async function enter(uid, viewport = { width: 390, height: 844 }, mockVv = false) {
  const context = await browser.newContext({
    viewport,
    hasTouch: true,
    isMobile: viewport.width < 600,
  });
  contexts.push(context);
  if (mockVv) await context.addInitScript((h) => {
    const listeners = {};
    const vv = { height: h, offsetTop: 0, width: window.innerWidth,
      addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
      removeEventListener: (t, f) => { listeners[t] = (listeners[t] || []).filter((x) => x !== f); } };
    Object.defineProperty(window, "visualViewport", { configurable: true, get: () => vv });
    window.__setVvHeight = (next) => { vv.height = next; (listeners.resize || []).forEach((f) => f()); };
  }, viewport.height);
  const p = await context.newPage();
  p.setDefaultTimeout(12000);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(uid === 1 ? "http://127.0.0.1:8037/demo/1" : "http://localhost:8037/demo/2");
  await p.locator("nav").waitFor();
  return p;
}
const send = (p, body) => p.evaluate(async (text) => {
  const fd = new FormData();
  fd.append("kind", "text"); fd.append("body", text);
  fd.append("request_id", crypto.randomUUID());
  const r = await fetch("/api/chat", { method: "POST", credentials: "include", headers: { "X-Home": "1" }, body: fd });
  if (!r.ok) throw Error("send " + r.status);
  return (await r.json()).id;
}, body);
const setThemeApi = (p, theme) => p.evaluate(async (t) => {
  const r = await fetch("/api/chat/theme", { method: "PUT", credentials: "include",
    headers: { "Content-Type": "application/json", "X-Home": "1" }, body: JSON.stringify({ theme: t }) });
  if (!r.ok) throw Error("theme " + r.status);
  return r.json();
}, theme);
const savedThemeApi = (p) => p.evaluate(async () =>
  (await (await fetch("/api/state", { credentials: "include" })).json()).chatTheme);
const unread = (p) => p.evaluate(async () =>
  (await (await fetch("/api/chat?after=2147483647&limit=1", { credentials: "include" })).json()).unread);
async function waitFor(fn, want, label, timeout = 15000) {
  const deadline = Date.now() + timeout;
  let got;
  while (Date.now() < deadline) {
    got = await fn();
    if (got === want) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.fail(`${label}: got ${got}, want ${want}`);
}
const chatTheme = (p) => p.evaluate(() => document.querySelector(".chat")?.dataset.theme);
const waitTheme = (p, want, label) => waitFor(() => chatTheme(p), want, label || `theme ${want}`);
const waitUnread = (p, want, label) => waitFor(() => unread(p), want, label, 12000);
async function openChat(p) {
  await p.locator("nav button").filter({ hasText: "聊天" }).click();
  await p.locator(".chat .msgs").waitFor();
}
async function openPanel(p) {
  await p.locator(".chat .capsule").click();
  await p.locator(".theme-overlay .theme-panel").waitFor();
  await p.waitForTimeout(150);
}
const panelGone = (p) => p.locator(".theme-overlay").waitFor({ state: "detached" });

try {
  const b = await enter(2); // 小兔
  const seed = await enter(1);
  await setThemeApi(seed, "A");
  await setThemeApi(b, "A");
  for (let i = 0; i < 24; i++) await send(b, TAG + "消息" + i);
  for (let i = 0; i < 3; i++) await send(seed, TAG + "自己" + i);
  for (let i = 0; i < 3; i++) await send(b, TAG + "尾巴" + i);
  await seed.context().close();

  // --- dialog operability at phone and wide sizes ---
  const sizes = [
    { viewport: { width: 375, height: 812 }, close: "esc", mockVv: true },
    { viewport: { width: 390, height: 844 }, close: "cancel" },
    { viewport: { width: 393, height: 852 }, close: "close" },
    { viewport: { width: 1920, height: 920 }, close: "use" },
  ];
  for (const { viewport, close, mockVv } of sizes) {
    const label = `${viewport.width}x${viewport.height}`;
    const p = await enter(1, viewport, mockVv);
    await openChat(p);
    await p.locator(".chat .row").filter({ hasText: TAG + "尾巴2" }).waitFor();
    await waitTheme(p, "A", label + " starts on A");
    await p.locator(".chat footer input").fill("草稿保留");
    await openPanel(p);
    const probe = await p.evaluate(() => {
      const overlay = document.querySelector(".theme-overlay");
      const panel = document.querySelector(".theme-panel");
      const nav = document.querySelector("body > nav");
      const chat = document.querySelector(".chat");
      const hit = (sel) => {
        const el = panel.querySelector(sel);
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { inPanel: !!top?.closest(".theme-panel"), top: top?.className || top?.tagName,
          rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right } };
      };
      const navRect = nav.getBoundingClientRect();
      const navHit = document.elementFromPoint(
        navRect.left + navRect.width / 2, navRect.top + navRect.height / 2);
      return {
        overlayParent: overlay.parentElement === document.body,
        overlayZ: Number(getComputedStyle(overlay).zIndex),
        navZ: Number(getComputedStyle(nav).zIndex),
        navInert: nav.hasAttribute("inert"),
        chatInert: chat.hasAttribute("inert"),
        focusInPanel: !!document.activeElement?.closest(".theme-panel"),
        cancel: hit("[data-theme-cancel]"),
        use: hit("[data-theme-use]"),
        closeBtn: hit("[data-theme-close]"),
        navHitInOverlay: !!navHit?.closest(".theme-overlay"),
        draft: document.querySelector(".chat footer input")?.value,
        innerH: window.innerHeight, innerW: window.innerWidth,
      };
    });
    assert(probe.overlayParent, label + ": overlay teleported to body");
    assert(probe.overlayZ > probe.navZ, `${label}: overlay z ${probe.overlayZ} > nav z ${probe.navZ}`);
    assert(probe.navInert && probe.chatInert, label + ": background inert while panel open");
    assert(probe.focusInPanel, label + ": focus lands inside panel");
    for (const key of ["cancel", "use", "closeBtn"]) {
      assert(probe[key].inPanel, `${label}: ${key} centre hit-tests to panel, got ${probe[key].top}`);
      assert(probe[key].rect.bottom <= probe.innerH + 1 && probe[key].rect.top >= -1
        && probe[key].rect.left >= -1 && probe[key].rect.right <= probe.innerW + 1,
        `${label}: ${key} fully in viewport ${JSON.stringify(probe[key].rect)}`);
    }
    assert(probe.navHitInOverlay, label + ": nav centre is covered by overlay, not clickable");
    assert.equal(probe.draft, "草稿保留", label + ": draft kept while panel open");
    // Tab is trapped inside the dialog.
    for (let i = 0; i < 10; i++) await p.keyboard.press("Tab");
    assert(await p.evaluate(() => !!document.activeElement?.closest(".theme-panel")),
      label + ": Tab stays inside panel");
    await p.keyboard.press("Shift+Tab");
    assert(await p.evaluate(() => !!document.activeElement?.closest(".theme-panel")),
      label + ": Shift+Tab stays inside panel");

    if (close === "cancel") {
      // Background (mask) tap must not navigate away behind the panel.
      await p.mouse.click(8, 8);
      await panelGone(p);
      assert(await p.locator(".chat .msgs").isVisible(), label + ": mask tap does not leave chat");
      await openPanel(p);
    }
    if (mockVv) {
      // Keyboard opens while the panel is up: actions stay visible
      // above it and remain really clickable.
      await p.evaluate((h) => window.__setVvHeight(h), viewport.height - 336);
      await p.waitForTimeout(450);
      const kb = await p.evaluate(() => {
        const r = document.querySelector("[data-theme-use]").getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { bottom: r.bottom, inPanel: !!top?.closest(".theme-panel") };
      });
      assert(kb.bottom <= viewport.height - 336 + 1,
        `${label}: use button above keyboard, bottom=${kb.bottom}`);
      assert(kb.inPanel, label + ": use button hit-tests to panel with keyboard open");
      await p.evaluate((h) => window.__setVvHeight(h), viewport.height);
      await p.waitForTimeout(450);
    }
    if (close === "use") {
      await p.locator('.theme-card[data-theme="B"]').click();
      await waitTheme(p, "B", label + " preview B");
      await p.locator("[data-theme-use]").click();
      await panelGone(p);
      await waitTheme(p, "B", label + " saved B applied");
      assert.equal((await savedThemeApi(p)).theme, "B", label + ": B persisted server-side");
      await setThemeApi(p, "A"); // restore for the next size / suites
      await waitTheme(p, "A", label + " remote reset back to A");
    } else {
      // Reading position survives a preview switch and the revert.
      if (close === "close") {
        await p.locator("[data-theme-cancel]").click();
        await panelGone(p);
        await p.waitForTimeout(650); // let the cancel restore window finish
        const anchor = await p.evaluate((TAG) => {
          const msgs = document.querySelector(".chat .msgs");
          const row = [...msgs.querySelectorAll(".row")]
            .find((r) => r.textContent.includes(TAG + "消息10"));
          msgs.scrollTop += row.getBoundingClientRect().top
            - msgs.getBoundingClientRect().top - 200;
          // The restore invariant is the first visible row + offset.
          const view = msgs.getBoundingClientRect();
          const first = [...msgs.querySelectorAll(".row[data-id]")]
            .find((r) => r.getBoundingClientRect().bottom > view.top);
          return { id: first.dataset.id };
        }, TAG);
        await p.waitForTimeout(250);
        const offsetOf = () => p.evaluate((id) => {
          const msgs = document.querySelector(".chat .msgs");
          const row = msgs.querySelector(`.row[data-id="${id}"]`);
          return row.getBoundingClientRect().top - msgs.getBoundingClientRect().top;
        }, anchor.id);
        const before = await offsetOf();
        await openPanel(p);
        await p.locator('.theme-card[data-theme="F"]').click();
        await waitTheme(p, "F", label + " preview F");
        await p.waitForTimeout(700);
        assert(Math.abs((await offsetOf()) - before) <= 6,
          `${label}: first-visible row kept across preview (${before} -> ${await offsetOf()})`);
      } else {
        await p.locator('.theme-card[data-theme="F"]').click();
        await waitTheme(p, "F", label + " preview F");
      }
      if (close === "esc") await p.keyboard.press("Escape");
      else if (close === "cancel") await p.locator("[data-theme-cancel]").click();
      else await p.locator("[data-theme-close]").click();
      await panelGone(p);
      await waitTheme(p, "A", label + " cancel/esc/close rolls back to saved A");
    }
    const after = await p.evaluate(() => ({
      focusCapsule: document.activeElement?.classList.contains("capsule"),
      navInert: document.querySelector("body > nav")?.hasAttribute("inert"),
      draft: document.querySelector(".chat footer input")?.value,
    }));
    assert(after.focusCapsule, label + ": focus returns to capsule after close");
    assert(!after.navInert, label + ": nav usable again after close");
    assert.equal(after.draft, "草稿保留", label + ": draft kept after close");
    await p.context().close();
  }

  // --- grouping, bottom stick, read occlusion (390) ---
  const a = await enter(1);
  await openChat(a);
  await a.locator(".chat .row").filter({ hasText: TAG + "尾巴2" }).waitFor();
  await waitUnread(a, 0, "seed seen");
  const grouping = await a.evaluate((TAG) => {
    const rows = [...document.querySelectorAll(".chat .row")];
    const find = (t) => rows.find((r) => r.textContent.includes(t));
    return {
      cont1: find(TAG + "消息1")?.classList.contains("cont"),
      cont5: find(TAG + "消息5")?.classList.contains("cont"),
      ownFirst: find(TAG + "自己0")?.classList.contains("cont"),
      ownCont: find(TAG + "自己1")?.classList.contains("cont"),
      tailFirst: find(TAG + "尾巴0")?.classList.contains("cont"),
      tailCont: find(TAG + "尾巴1")?.classList.contains("cont"),
    };
  }, TAG);
  assert(grouping.cont1 && grouping.cont5 && grouping.ownCont && grouping.tailCont,
    "consecutive same-sender rows grouped: " + JSON.stringify(grouping));
  assert(!grouping.ownFirst && !grouping.tailFirst,
    "sender switch starts a new group: " + JSON.stringify(grouping));
  await openPanel(a);
  await a.locator('.theme-card[data-theme="B"]').click();
  await a.locator("[data-theme-use]").click();
  await panelGone(a);
  await waitTheme(a, "B", "B applied for grouping check");
  const avatars = await a.evaluate((TAG) => {
    const rows = [...document.querySelectorAll(".chat .row")];
    const find = (t) => rows.find((r) => r.textContent.includes(t));
    const vis = (t) => getComputedStyle(find(t).querySelector(".avatar")).visibility;
    return { first: vis(TAG + "自己0"), cont: vis(TAG + "自己1") };
  }, TAG);
  assert.equal(avatars.first, "visible", "B: group-first avatar shown");
  assert.equal(avatars.cont, "hidden", "B: grouped avatar hidden");
  // Stuck to bottom: switching to the thick-bordered F must not
  // leave the last message clipped by the input bar.
  await a.locator(".chat .msgs").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await a.waitForTimeout(250);
  await openPanel(a);
  await a.locator('.theme-card[data-theme="F"]').click();
  await waitTheme(a, "F", "preview F at bottom");
  await a.waitForTimeout(500);
  const bottom = await a.evaluate(() => {
    const msgs = document.querySelector(".chat .msgs");
    const rows = msgs.querySelectorAll(".row");
    const last = rows[rows.length - 1].getBoundingClientRect();
    return { lastBottom: last.bottom, msgsBottom: msgs.getBoundingClientRect().bottom,
      gap: msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight };
  });
  assert(bottom.lastBottom <= bottom.msgsBottom + 2 && bottom.gap < 120,
    `last message fully visible after F switch: ${JSON.stringify(bottom)}`);
  await a.locator("[data-theme-cancel]").click();
  await panelGone(a);
  await waitTheme(a, "B", "cancel returns to saved B");
  await setThemeApi(a, "A");
  await waitTheme(a, "A", "reset to A");

  // Message arriving behind the panel is not read until seen.
  await a.locator(".chat .msgs").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await a.waitForTimeout(400);
  await waitUnread(a, 0, "read baseline before occlusion");
  await openPanel(a);
  await send(b, TAG + "遮挡");
  await a.locator(".chat .row").filter({ hasText: TAG + "遮挡" }).waitFor();
  await a.waitForTimeout(1500);
  assert.equal(await unread(a), 1, "message behind panel stays unread");
  await a.locator("[data-theme-cancel]").click();
  await panelGone(a);
  await waitUnread(a, 0, "seen after panel closes, then read");

  // --- same account, already-open pages sync; 小兔 independent ---
  const a2 = await enter(1);
  await openChat(a2);
  await a2.locator(".chat .row").filter({ hasText: TAG + "遮挡" }).waitFor();
  await waitTheme(a2, "A", "second device starts on A");
  await openChat(b);
  await b.locator(".chat .row").filter({ hasText: TAG + "遮挡" }).waitFor();
  await waitTheme(b, "A", "bunny starts on own A");
  await openPanel(a);
  await a.locator('.theme-card[data-theme="E"]').click();
  await a.locator("[data-theme-use]").click();
  await panelGone(a);
  await waitTheme(a, "E", "first device saved E");
  await waitTheme(a2, "E", "second open page syncs to E without reload");
  await a2.waitForTimeout(1200);
  assert.equal(await chatTheme(b), "A", "bunny keeps own theme");

  // Preview is not interrupted by a remote save; cancel reveals it.
  await openPanel(a2);
  await a2.locator('.theme-card[data-theme="C"]').click();
  await waitTheme(a2, "C", "preview C on second device");
  await setThemeApi(a, "F");
  await a2.waitForTimeout(7000); // at least one state pull
  assert.equal(await chatTheme(a2), "C", "remote save does not interrupt preview");
  const cur = await a2.evaluate(() =>
    document.querySelector('.theme-card[data-theme="F"] .tc-cur')?.textContent || "");
  assert(cur.includes("当前"), "panel marks newest saved theme as current: " + cur);
  await a2.locator("[data-theme-cancel]").click();
  await panelGone(a2);
  await waitTheme(a2, "F", "cancel reveals latest saved F");

  // Late/stale state (old rev) must not roll the theme back.
  await a2.route("**/api/state*", async (route) => {
    const res = await route.fetch();
    const data = await res.json().catch(() => null);
    if (data) data.chatTheme = { theme: "B", rev: 0 };
    await route.fulfill({ response: res, json: data ?? undefined });
  });
  await a2.waitForTimeout(7000);
  assert.equal(await chatTheme(a2), "F", "stale rev state ignored");
  await a2.unroute("**/api/state*");

  // Offline save keeps the panel and preview; retry succeeds.
  await openPanel(a2);
  await a2.locator('.theme-card[data-theme="D"]').click();
  await waitTheme(a2, "D", "preview D");
  await a2.route("**/api/chat/theme", (route) => route.abort());
  await a2.locator("[data-theme-use]").click();
  await a2.locator(".theme-msg").waitFor();
  assert(await a2.locator(".theme-panel").isVisible(), "failed save keeps panel open");
  assert.equal(await chatTheme(a2), "D", "failed save keeps preview");
  await a2.unroute("**/api/chat/theme");
  await a2.locator("[data-theme-use]").click();
  await panelGone(a2);
  await waitTheme(a2, "D", "retry saves D");
  assert.equal((await savedThemeApi(a2)).theme, "D", "D persisted after retry");

  // Foreground recovery: hidden page does not pull, visible catches up.
  await setThemeApi(a, "A");
  await waitTheme(a2, "A", "reset A before foreground check");
  await a2.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await setThemeApi(a, "E");
  await a2.waitForTimeout(6500);
  assert.equal(await chatTheme(a2), "A", "hidden page does not sync theme");
  await a2.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await waitTheme(a2, "E", "foreground catches up to E");
  await setThemeApi(a, "A");
  await waitTheme(a2, "A", "final reset to A");
  assert.equal(await chatTheme(b), "A", "bunny still on own A at the end");

  // Account switch under an open chat closes it instead of mixing
  // identities (simulated by a state response for the other user).
  await a2.route("**/api/state*", async (route) => {
    const res = await route.fetch();
    const data = await res.json().catch(() => null);
    if (data) data.me = 2;
    await route.fulfill({ response: res, json: data ?? undefined });
  });
  await a2.locator(".chat").waitFor({ state: "detached", timeout: 15000 });
  await a2.unroute("**/api/state*");

  assert.deepEqual(errors, []);
  console.log("Chat theme: dialog clicks/focus/inert, read occlusion, grouping, position, cross-device sync, preview/cancel, stale/offline/foreground passed");
} finally {
  for (const c of contexts) await c.close().catch(() => {});
  await browser.close();
}
