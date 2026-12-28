import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({});
const errors = [];
const tabs = await browser.newContext({ isMobile: true, hasTouch: true });
const click = async (p, name) => {
  const btn = p.getByRole("button", { name, exact: true }).first();
  await btn.waitFor({ state: "attached" });
  await btn.evaluate((el) => el.click()); // animated buttons never stabilise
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
    assert((await sample(ms)).length > 1000, key + " hug face visible at " + ms);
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
try {
  const a = await enter(1, 390, 844),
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
  await a.getByRole("button", { name: "导出高清图", exact: true }).waitFor();
  await a.waitForFunction(() => !document.querySelector("button:disabled") || [...document.querySelectorAll("button")].some(b=>b.textContent.includes("导出高清图") && !b.disabled));
  await click(a, "导出高清图");
  await a.waitForFunction(
    () => document.querySelector(".print")?.naturalWidth === 1440,
    null, { timeout: 30000 },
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
} finally {
  await browser.close();
}
