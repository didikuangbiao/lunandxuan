// Stage 1 (chat themes): floating name capsule over a full-height
// message list, 820px centred column on wide screens, and keyboard
// opening must not reserve nav space twice. Requires preview on 8037.
import { chromium } from "playwright";
import assert from "node:assert/strict";

const browser = await chromium.launch({});
const errors = [];
async function enter(uid, viewport, longName = false, mockVv = false) {
  const context = await browser.newContext({ viewport, hasTouch: true, isMobile: viewport.width < 600 });
  if (mockVv) await context.addInitScript((h) => {
    const listeners = {};
    const vv = { height: h, offsetTop: 0, width: window.innerWidth,
      addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
      removeEventListener: (t, f) => { listeners[t] = (listeners[t] || []).filter((x) => x !== f); } };
    Object.defineProperty(window, "visualViewport", { configurable: true, get: () => vv });
    window.__setVvHeight = (h, top = 0) => { vv.height = h; vv.offsetTop = top; (listeners.resize || []).forEach((f) => f()); };
  }, viewport.height);
  const p = await context.newPage();
  p.setDefaultTimeout(9000);
  p.on("pageerror", (e) => errors.push(e.message));
  if (longName) {
    await p.route("**/api/state*", async (route) => {
      const res = await route.fetch();
      const data = await res.json().catch(() => null);
      if (data?.users) for (const u of data.users) if (u.id !== data.me) u.name = "一个非常非常非常长的对方名字呀呀呀";
      await route.fulfill({ response: res, json: data ?? undefined });
    });
  }
  await p.goto((uid === 1 ? "http://127.0.0.1:8037/demo/1" : "http://localhost:8037/demo/2"));
  await p.locator("nav").waitFor();
  return p;
}
const send = (p, body) => p.evaluate(async (text) => {
  const fd = new FormData();
  fd.append("kind", "text"); fd.append("body", text);
  fd.append("request_id", crypto.randomUUID());
  const r = await fetch("/api/chat", { method: "POST", credentials: "include", headers: { "X-Home": "1" }, body: fd });
  if (!r.ok) throw Error("send " + r.status);
}, body);
async function openChat(p) {
  await p.locator("nav button").filter({ hasText: "聊天" }).click();
  await p.locator(".chat .msgs").waitFor();
}

try {
  const b = await enter(2, { width: 390, height: 844 });
  const tag = "布局" + Date.now().toString(36) + "-";
  for (let i = 0; i < 30; i++) await send(b, tag + i);

  // --- phone: floating capsule, transparent header, sides scrollable ---
  const a = await enter(1, { width: 390, height: 844 }, true, true);
  await openChat(a);
  await a.locator(".chat .row").filter({ hasText: tag + 29 }).waitFor();
  const phone = await a.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const rect = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
    const header = q(".chat header"), capsule = q(".chat .capsule"), inner = q(".chat .capsule-inner");
    const back = q(".chat .chat-back"), msgs = q(".chat .msgs"), name = q(".chat .capsule-name");
    const cap = rect(capsule);
    const side = document.elementFromPoint(382, (cap.top + cap.bottom) / 2);
    return {
      headerPE: getComputedStyle(header).pointerEvents,
      capsulePE: getComputedStyle(capsule).pointerEvents,
      backPE: getComputedStyle(back).pointerEvents,
      headerBg: getComputedStyle(header).backgroundColor,
      capsule: cap, inner: rect(inner), back: rect(back), msgs: rect(msgs),
      chat: rect(q(".chat")),
      padTop: parseFloat(getComputedStyle(msgs).paddingTop),
      aria: capsule.getAttribute("aria-label") || "",
      nameText: name?.textContent || "",
      nameTruncated: !!name && name.scrollWidth > name.clientWidth,
      nameOverflow: name ? getComputedStyle(name).textOverflow : "",
      sideInMsgs: !!side?.closest(".msgs"),
      sideTag: side ? side.className || side.tagName : "",
    };
  });
  assert.equal(phone.headerPE, "none", "transparent header container must not take gestures");
  assert.equal(phone.capsulePE, "auto");
  assert.equal(phone.backPE, "auto");
  assert.ok(phone.inner.height >= 36 && phone.inner.height <= 40, `capsule visual 36-40px, got ${phone.inner.height}`);
  assert.ok(phone.capsule.height >= 44, `capsule touch >=44px, got ${phone.capsule.height}`);
  assert.ok(phone.back.height >= 44 && phone.back.width >= 44, "back touch >=44px");
  assert.ok(phone.back.right <= phone.capsule.left, "back independent on the left");
  assert.ok(phone.msgs.top <= phone.chat.top + 1, "message list extends to top edge under header");
  assert.ok(phone.padTop >= phone.capsule.bottom - phone.chat.top, `first-screen top padding ${phone.padTop} clears capsule bottom ${phone.capsule.bottom}`);
  assert.ok(phone.aria.includes("一个非常非常非常长的对方名字呀呀呀"), "full name kept for screen readers: " + phone.aria);
  assert.ok(phone.nameTruncated && phone.nameOverflow === "ellipsis", "long peer name truncates with ellipsis");
  assert.ok(phone.capsule.right < 390 - 40, "capsule leaves side space");
  assert.ok(phone.sideInMsgs, `side of capsule hits message list, got ${phone.sideTag}`);

  // Scrolling from the side strip beside the capsule moves the list.
  await a.locator(".chat .msgs").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await a.waitForTimeout(150);
  const before = await a.locator(".chat .msgs").evaluate((el) => el.scrollTop);
  await a.mouse.move(382, (phone.capsule.top + phone.capsule.bottom) / 2);
  await a.mouse.wheel(0, -600);
  await a.waitForTimeout(300);
  const after = await a.locator(".chat .msgs").evaluate((el) => el.scrollTop);
  assert.ok(after < before, `wheel beside capsule scrolls messages (${before} -> ${after})`);
  // First message can scroll fully clear of the capsule. In the
  // shared verify database earlier suites leave history pages, so
  // keep returning to the top until paging is exhausted.
  let firstTop = -1;
  for (let i = 0; i < 30; i++) {
    await a.locator(".chat .msgs").evaluate((el) => { el.scrollTop = 0; el.dispatchEvent(new Event("scroll")); });
    await a.waitForTimeout(450);
    const state = await a.evaluate(() => {
      const el = document.querySelector(".chat .msgs");
      const first = document.querySelector(".chat .msgs > *");
      return { top: el.scrollTop, firstTop: first ? first.getBoundingClientRect().top : -1 };
    });
    firstTop = state.firstTop;
    if (state.top === 0 && firstTop >= phone.capsule.bottom - 1) break;
  }
  assert.ok(firstTop >= phone.capsule.bottom - 1, `earliest content clears capsule (${firstTop} >= ${phone.capsule.bottom})`);

  // --- keyboard: nav reserve drops to zero, no double occupation ---
  const kb = await a.evaluate(async () => {
    const footer = document.querySelector(".chat footer");
    const nav = document.querySelector("body > nav");
    window.__setVvHeight(window.innerHeight - 336); // software keyboard opens
    await new Promise((r) => setTimeout(r, 250));
    // Nav reserve may live in footer padding or margin (floating
    // input bar); measure the total bottom occupation either way.
    const occupation = () => parseFloat(getComputedStyle(footer).paddingBottom)
      + parseFloat(getComputedStyle(footer).marginBottom);
    const open = { padBottom: occupation(),
      navDisplay: nav ? getComputedStyle(nav).display : "absent",
      chatH: document.querySelector(".chat").getBoundingClientRect().height };
    window.__setVvHeight(window.innerHeight);
    await new Promise((r) => setTimeout(r, 250));
    const closed = { padBottom: occupation() };
    return { open, closed, inner: window.innerHeight };
  });
  assert.ok(kb.open.padBottom <= 20, `keyboard open: footer reserves no nav space, occupation=${kb.open.padBottom}`);
  assert.equal(kb.open.navDisplay, "none", "keyboard open hides nav");
  assert.ok(Math.abs(kb.open.chatH - (kb.inner - 336)) < 2, "chat sized to visual viewport");
  assert.ok(kb.closed.padBottom > kb.open.padBottom, "keyboard closed restores nav reserve once");

  // Sample intermediate frames too. Safari pans the visual viewport
  // during focus and sends multiple events while candidates appear.
  const original = await a.locator(".chat").getAttribute("data-theme");
  for (const theme of "ABCDEF") {
    const motion = await a.evaluate(async theme => {
      // Exercise each skin's actual CSS without changing account preferences.
      document.querySelector(".chat").dataset.theme = theme;
      const list = document.querySelector(".msgs");
      const footer = document.querySelector(".chat footer");
      const input = footer.querySelector("input");
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      input.focus();
      list.scrollTop = list.scrollHeight;
      await frame();
      const frames = [];
      for (const h of [844,790,735,710,540,485,530,720,765,844]) {
        const top = Math.round((844-h)*0.55);
        window.__setVvHeight(h,top);
        await frame();
        frames.push({h, bottom:footer.getBoundingClientRect().bottom-top,
          head:document.querySelector(".chat header").getBoundingClientRect().top-top,
          gap:list.scrollHeight-list.clientHeight-list.scrollTop});
      }
      list.scrollTop = 320;
      await frame();
      const history = list.scrollTop;
      for (const h of [510,470,844]) {
        window.__setVvHeight(h);
        await frame();
      }
      input.blur();
      return {theme, frames, drift:list.scrollTop-history,
        locked:getComputedStyle(document.documentElement).overflowY};
    }, theme);
    for (const [i,f] of motion.frames.entries()) {
      const prev = motion.frames[i-1];
      assert.ok(Math.abs(f.head)<2 && f.bottom <= f.h && Math.abs(f.gap)<2, JSON.stringify(motion));
      if (prev) assert.ok(f.h < prev.h ? f.bottom <= prev.bottom+1 : f.bottom >= prev.bottom-1, JSON.stringify(motion));
    }
    assert.ok(Math.abs(motion.drift)<2);
    assert.equal(motion.locked,"hidden");
  }
  await a.locator(".chat").evaluate((el,t) => el.dataset.theme=t, original);
  await a.locator(".chat [aria-label='表情']").click();
  await a.locator(".chat .stickers").waitFor();
  await a.locator(".chat footer input").focus();
  await a.locator(".chat .stickers").waitFor({state:"detached"});
  await a.locator(".chat-back").click();
  await a.locator(".chat").waitFor({state:"detached"});
  assert.equal(await a.evaluate(() => document.documentElement.classList.contains("chat-locked")), false);

  // --- wide: 820 column centred, background full width ---
  const wide = await enter(1, { width: 1920, height: 920 });
  await openChat(wide);
  await wide.locator(".chat .row").filter({ hasText: tag + 29 }).waitFor();
  const w = await wide.evaluate(() => {
    const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, top: r.top, bottom: r.bottom }; };
    const rows = [...document.querySelectorAll(".chat .row")];
    return {
      chat: rect(document.querySelector(".chat")),
      msgs: rect(document.querySelector(".chat .msgs")),
      capsule: rect(document.querySelector(".chat .capsule")),
      back: rect(document.querySelector(".chat .chat-back")),
      footer: rect(document.querySelector(".chat footer")),
      input: rect(document.querySelector(".chat footer input")),
      rowLeft: Math.min(...rows.map((r) => r.getBoundingClientRect().left)),
      rowRight: Math.max(...rows.map((r) => r.getBoundingClientRect().right)),
    };
  });
  const colLeft = (1920 - 820) / 2, colRight = colLeft + 820;
  assert.ok(w.chat.width >= 1919 && w.msgs.width >= 1919, "background/list span full width");
  assert.ok(w.rowLeft >= colLeft - 1 && w.rowRight <= colRight + 1, `rows in 820 column [${w.rowLeft},${w.rowRight}] vs [${colLeft},${colRight}]`);
  assert.ok(Math.abs((w.capsule.left + w.capsule.right) / 2 - 960) < 60, "capsule centred in column");
  assert.ok(w.back.left >= colLeft - 1, "back aligned to column left");
  assert.ok(w.input.left >= colLeft - 1 && w.input.right <= colRight + 1, "input bar aligned to column");

  assert.deepEqual(errors, []);
  console.log("Chat layout: floating capsule, side scroll, keyboard reserve, 820 column passed");
} finally {
  await browser.close();
}
