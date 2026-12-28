import { chromium } from "playwright";
import assert from "node:assert/strict";
// Anti-throttling flags: two pages must keep their 100ms visit polling
// alive in a real (headed) Chrome, where an occluded/background page
// would otherwise be timer-throttled and look like a sync failure.
// HEADED=1 reproduces against a visible browser window.
const browser = await chromium.launch({
  headless: !process.env.HEADED,
  args: [
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
  ],
});
const errors = [];
const tabs = await browser.newContext({ isMobile: true, hasTouch: true });
await tabs.tracing.start({ screenshots: true, snapshots: true });
// Real tap at the button centre, never a DOM click: a DOM click bypasses
// disabled and occluded states, which is how the HD-export wait used to
// hang with no clue. Animated buttons may move, so re-measure and
// re-hit-test before each attempt; the failure message says whether the
// button was disabled, occluded, or zero-size.
const click = async (p, name) => {
  const btn = p.getByRole("button", { name, exact: true }).first();
  await btn.waitFor({ state: "attached" });
  let state;
  let prevRect = null;
  for (let attempt = 0; attempt < 24; attempt++) {
    // Probe several points: a fixed nav may cover the centre of a
    // partly-scrolled button while another part is genuinely tappable.
    // Every candidate is hit-tested, so occlusion is never bypassed.
    state = await btn.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const points = [
        [0.5, 0.5], [0.5, 0.25], [0.5, 0.75],
        [0.25, 0.5], [0.75, 0.5], [0.5, 0.1], [0.5, 0.9],
      ];
      let hitDesc = "none";
      for (const [fx, fy] of points) {
        const cx = r.x + r.width * fx;
        const cy = r.y + r.height * fy;
        if (cx < 0 || cy < 0 || cx >= innerWidth || cy >= innerHeight)
          continue;
        const hit = document.elementFromPoint(cx, cy);
        if (hit) hitDesc = hit.tagName + "." + hit.className;
        if (hit && (hit === el || el.contains(hit)))
          return {
            disabled: el.disabled,
            width: Math.round(r.width),
            height: Math.round(r.height),
            cx, cy, hit: true, hitDesc,
            rect: [r.x, r.y, r.width, r.height],
          };
      }
      return {
        disabled: el.disabled,
        width: Math.round(r.width),
        height: Math.round(r.height),
        cx: r.x + r.width / 2,
        cy: r.y + r.height / 2,
        hit: false,
        hitDesc,
        offscreen:
          r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth,
      };
    });
    if (!state.disabled && state.hit && state.width > 0 && state.height > 0) {
      // Sheets slide in: tapping a moving button can land on the
      // backdrop and close the sheet. Wait for the rect to settle
      // (within a few px, so pulsing buttons still qualify).
      const stable =
        prevRect &&
        state.rect.every((v, i) => Math.abs(v - prevRect[i]) < 3);
      prevRect = state.rect;
      if (stable || attempt > 16) {
        await p.touchscreen.tap(state.cx, state.cy);
        return;
      }
      await p.waitForTimeout(120);
      continue;
    }
    prevRect = null;
    // Offscreen, or inside a sheet whose fold covers it: scroll it to
    // the centre and probe again. The hit test still gates the tap.
    if (state.offscreen || (!state.hit && attempt % 4 === 3))
      await btn
        .evaluate((el) => el.scrollIntoView({ block: "center" }))
        .catch(() => {});
    await p.waitForTimeout(250);
  }
  throw Error(
    `click "${name}" not actionable: ` +
      JSON.stringify(state) +
      (state.disabled
        ? " (disabled: product/timing)"
        : !state.hit
          ? " (occluded at centre: layout/product)"
          : " (zero-size: layout/product)"),
  );
};
async function enter(uid, width, height) {
  const p = await tabs.newPage();
  await p.setViewportSize({ width, height });
  p.setDefaultTimeout(9000);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto("http://127.0.0.1:8037/demo/" + uid);
  await click(p, "回家");
  return p;
}
async function sync(p) {
  await p.evaluate(() => window.dispatchEvent(new Event("online")));
}
async function paint(p, points, color) {
  await click(p, color);
  const canvas = p.locator(".studio canvas");
  await canvas.scrollIntoViewIfNeeded();
  const r = await canvas.boundingBox();
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    await p.mouse.move(r.x + x * r.width, r.y + y * r.height, {
      steps: i ? 5 : 1,
    });
    if (!i) await p.mouse.down();
  }
  await p.mouse.up();
}
async function capture(p, name) {
  await p.waitForTimeout(800);
  await p.screenshot({ path: "/tmp/day-room-" + name + ".png" });
}
// Compare only the faces. Weather, light and hearts should continue to move.
async function checkFaces(p, key) {
  const stage = p.locator(".stage");
  const box = await stage.boundingBox();
  const clip = {
    x: Math.round(box.x + 0.135 * box.width),
    y: Math.round(box.y + 0.386 * box.height),
    width: Math.floor(box.width * 0.38),
    height: Math.floor(box.height * 0.099),
  };
  const sample = async (ms) => {
    await stage.evaluate((el, time) => {
      for (const animation of el.getAnimations({ subtree: true })) {
        animation.pause();
        animation.currentTime = animation.effect.target.classList.contains(
          "painting",
        )
          ? 1000
          : time;
      }
    }, ms);
    return p.screenshot({ clip });
  };
  const still = await sample(1000);
  for (const ms of [2350, 6250, 7080]) {
    assert(still.equals(await sample(ms)), key + " idle face at " + ms);
  }
  await stage.evaluate((el) => el.getAnimations({ subtree: true }).forEach((a) => a.play()));
  await click(p, "小兔");
  await click(p, "抱抱");
  await stage.locator(".heart").waitFor({ state: "attached" });
  for (const ms of [100, 360, 600, 950, 1400]) {
    const shot = await sample(ms);
    // Geometry: the painting (which carries the faces) must fill the
    // stage with a uniform, unskewed transform, and the stage aspect
    // must stay close to the artwork's 864x1821 so faces are not
    // stretched. Screenshot byte length proved none of this.
    const geo = await stage.evaluate((el) => {
      const paint = el.querySelector(".painting");
      const pr = paint.getBoundingClientRect();
      const sr = el.getBoundingClientRect();
      const m = new DOMMatrixReadOnly(getComputedStyle(paint).transform);
      return {
        pw: pr.width, ph: pr.height, sw: sr.width, sh: sr.height,
        a: m.a, b: m.b, c: m.c, d: m.d,
      };
    });
    assert(Math.abs(geo.pw - geo.sw) < 1 && Math.abs(geo.ph - geo.sh) < 1,
      key + " painting fills stage at " + ms + " " + JSON.stringify(geo));
    assert(Math.abs(geo.a - geo.d) < 0.02 && Math.abs(geo.b) < 0.02 && Math.abs(geo.c) < 0.02,
      key + " face transform uniform/unskewed at " + ms + " " + JSON.stringify(geo));
    assert(Math.abs(geo.sw / geo.sh / (864 / 1821) - 1) < 0.06,
      key + " stage aspect near artwork at " + ms + " " + JSON.stringify(geo));
    // Aligned local visual comparison: the hug face clip must match the
    // idle face clip pixel-for-pixel apart from a tiny allowance, so a
    // warped or shifted face fails even if the PNG is large.
    const diff = await p.evaluate(async ([x, y]) => {
      const load = (s) =>
        new Promise((res, rej) => {
          const i = new Image();
          i.onload = () => res(i);
          i.onerror = rej;
          i.src = "data:image/png;base64," + s;
        });
      const [ia, ib] = await Promise.all([load(x), load(y)]);
      if (ia.width !== ib.width || ia.height !== ib.height)
        return { ratio: 1, size: [ia.width, ia.height, ib.width, ib.height] };
      const c = document.createElement("canvas");
      c.width = ia.width;
      c.height = ia.height;
      const g = c.getContext("2d");
      g.drawImage(ia, 0, 0);
      const da = g.getImageData(0, 0, c.width, c.height).data;
      g.clearRect(0, 0, c.width, c.height);
      g.drawImage(ib, 0, 0);
      const db = g.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < da.length; i += 4)
        if (
          Math.abs(da[i] - db[i]) +
            Math.abs(da[i + 1] - db[i + 1]) +
            Math.abs(da[i + 2] - db[i + 2]) >
          60
        )
          n++;
      return { ratio: n / (c.width * c.height) };
    }, [still.toString("base64"), shot.toString("base64")]);
    assert(diff.ratio < 0.01,
      key + " hug face matches idle face at " + ms + " diff=" + JSON.stringify(diff));
    if (ms === 600 && key === "night")
      await p.screenshot({ path: "/tmp/day-room-affection.png" });
  }
  await stage.evaluate((el) =>
    el.getAnimations({ subtree: true }).forEach((a) => a.play()),
  );
  await stage.locator(".heart").waitFor({ state: "detached" });
}
async function start(p, title, mode) {
  await click(p, "接力画画");
  await click(p, mode);
  await click(p, "随机题目");
  await p.getByPlaceholder("画作名称").fill(title);
  await click(p, "开始创作");
  await p.locator(".studio canvas").waitFor();
}
async function resume(p, title) {
  await sync(p);
  await click(p, "接力画画");
  await p.locator(".ongoing").filter({ hasText: title }).click();
  await p.waitForFunction(
    () => document.querySelector(".paper img")?.naturalWidth > 0,
  );
}
let a, b;
try {
  a = await enter(1, 390, 844),
    b = await enter(2, 360, 740);
  await a.route("**/api/hug", (route) =>
    route.fulfill({ status: 200, json: null }),
  );
  for (const [page, uid] of [
    [a, 1],
    [b, 2],
  ]) {
    assert.equal(
      await page.evaluate(
        async () => (await (await fetch("/api/state")).json()).me,
      ),
      uid,
    );
  }
  for (const [key, label] of Object.entries({
    autumn: "秋日暖阳",
    night: "星空夜晚",
    rain: "雨天陪伴",
    snow: "冬日初雪",
  })) {
    await click(a, "切换天气");
    await click(a, label);
    await a.locator(".shade").waitFor({ state: "hidden" });
    await sync(b);
    await b.locator(".climate").filter({ hasText: label }).waitFor();
    assert(
      await a
        .locator(".stage")
        .evaluate(
          (el) =>
            getComputedStyle(el).clipPath === "none" &&
            el.getBoundingClientRect().width > innerWidth * 0.8,
        ),
      key + " scene should stay full size",
    );
    await capture(a, key);
    await checkFaces(a, key);
  }
  await start(a, "山间日出", "普通接力");
  await paint(
    a,
    [
      [0.04, 0.73],
      [0.29, 0.34],
      [0.55, 0.71],
      [0.76, 0.39],
      [0.96, 0.74],
    ],
    "绿色",
  );
  await click(a, "撤销");
  await click(a, "重做");
  await capture(a, "board");
  await click(b, "接力画画");
  await b.locator(".ongoing").filter({ hasText: "山间日出" }).click();
  await b.getByText(/等小熊接棒/).waitFor();
  await click(a, "交给对方");
  await a.getByText(/等小兔接棒/).waitFor();
  await b.locator(".paper canvas").waitFor();
  await b.waitForFunction(
    () => document.querySelector(".paper img")?.naturalWidth === 900,
  );
  await b.getByText(/当前是小兔/).waitFor();
  const rect = await b.locator(".paper canvas").boundingBox();
  await b.touchscreen.tap(
    rect.x + rect.width * 0.5,
    rect.y + rect.height * 0.35,
  );
  assert(await b.getByRole("button", { name: "撤销" }).isEnabled());
  await click(b, "撤销");
  await capture(b, "rabbit");
  await paint(
    b,
    Array.from({ length: 32 }, (_, i) => [
      0.55 + 0.13 * Math.cos(i * 0.204),
      0.35 + 0.13 * Math.sin(i * 0.204),
    ]),
    "红色",
  );
  await click(b, "提议完成");
  await b.getByText(/已保存，等/).waitFor();
  await sync(a);
  await click(a, "确认完成");
  await click(a, "收藏作品");
  // The board remounts after favouriting; export is disabled until the
  // paper image loads (ready) and download() silently no-ops before the
  // image has decoded. Wait for the node, its decode, and an enabled
  // button explicitly instead of clicking blind and timing out on .print.
  const boardState = () =>
    a.evaluate(() => {
      const img = document.querySelector(".paper img");
      const btn = [...document.querySelectorAll("button")].find((b) =>
        b.textContent.includes("导出高清图"),
      );
      const print = document.querySelector(".print");
      return {
        paper: img
          ? { complete: img.complete, naturalWidth: img.naturalWidth }
          : null,
        exportDisabled: btn ? btn.disabled : null,
        print: print
          ? {
              complete: print.complete,
              naturalWidth: print.naturalWidth,
              naturalHeight: print.naturalHeight,
              srcLength: print.src.length,
            }
          : null,
        toast: document.querySelector(".toast")?.textContent || "",
      };
    });
  try {
    await a.waitForFunction(
      () => {
        const img = document.querySelector(".paper img");
        return img && img.complete && img.naturalWidth === 900;
      },
      null,
      { timeout: 15000 },
    );
    await a.locator(".paper img").evaluate((el) => el.decode());
    await a.waitForFunction(
      () => {
        const btn = [...document.querySelectorAll("button")].find((b) =>
          b.textContent.includes("导出高清图"),
        );
        return btn && !btn.disabled;
      },
      null,
      { timeout: 15000 },
    );
  } catch (e) {
    throw Error(
      "board not ready for HD export (timing/product): " +
        JSON.stringify(await boardState()),
    );
  }
  await click(a, "导出高清图");
  try {
    await a.waitForFunction(
      () => {
        const print = document.querySelector(".print");
        return print && print.complete && print.naturalWidth === 1440;
      },
      null,
      { timeout: 15000 },
    );
    await a.locator(".print").evaluate((el) => el.decode());
  } catch (e) {
    await a.screenshot({ path: "/tmp/day-room-print-fail.png" });
    throw Error(
      "HD export .print never decoded to 1440 (product if paper ready " +
        "and button was enabled): " +
        JSON.stringify(await boardState()),
    );
  }
  assert.equal(
    await a.locator(".print").evaluate((el) => el.naturalHeight),
    1700,
    "HD export height",
  );
  await click(a, "逐回合回放");
  await a.getByText("逐回合回放", { exact: true }).waitFor();
  await click(a, "返回小屋");
  await click(a, "相框 1");
  await a.locator(".grid button").filter({ hasText: "山间日出" }).click();
  await click(a, "挂到相框");
  await click(b, "返回小屋");
  await sync(b);
  await b.locator(".frame img").first().waitFor();
  await capture(b, "wall");
  await start(b, "小小星球", "盲盒接力");
  const segment = [
    [0.5, 0],
    [0.38, 0.5],
    [0.5, 0.999],
  ];
  await paint(b, segment, "紫色");
  await click(b, "交给对方");
  await b.getByText(/已保存，等/).waitFor();
  await resume(a, "小小星球");
  assert.equal(
    await a.locator(".paper img").evaluate((i) => i.naturalHeight),
    20,
  );
  await paint(a, segment, "蓝色");
  await click(a, "交给对方");
  await a.getByText(/已保存，等/).waitFor();
  await sync(b);
  await b.waitForFunction(
    () => document.querySelector(".paper img")?.naturalHeight === 20,
  );
  await paint(b, segment, "绿色");
  await click(b, "揭晓盲盒");
  await b.waitForFunction(
    () => document.querySelector(".paper img")?.naturalHeight === 900,
  );
  await click(b, "返回小屋");
  await click(b, "美术馆");
  await capture(b, "gallery");
  assert.equal(await b.locator(".grid img").count(), 2);
  await click(b, "返回小屋");
  await click(b, "出门");
  await b.locator(".moods").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Room: scenes, both boards, favorite, replay, HD export, wall, gallery passed",
  );
  await tabs.tracing.stop();
} catch (e) {
  // Keep the failure trace and both pages' screenshots for diagnosis.
  await tabs.tracing.stop({ path: "/tmp/day-room-trace.zip" }).catch(() => {});
  for (const [name, page] of [["a", a], ["b", b]])
    if (page)
      await page
        .screenshot({ path: "/tmp/day-room-fail-" + name + ".png" })
        .catch(() => {});
  console.error("room failure trace: /tmp/day-room-trace.zip");
  throw e;
} finally {
  await browser.close();
}
