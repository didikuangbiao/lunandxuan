import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({});
const errors = [];
const url = "http://127.0.0.1:8037";
const click = async (p, t) => {
  console.log(t);
  await p.getByRole("button", { name: t, exact: true }).first().click();
};
const type = (p, t) => p.locator("textarea").fill(t);
const close = (p) => click(p, "关闭");
const sync = async (p) => {
  await p.reload();
  await p.locator("nav").waitFor();
};
async function open(uid, width, height) {
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 1,
  });
  const p = await context.newPage();
  p.setDefaultTimeout(4200);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(url + "/trial/" + uid);
  await click(p, "打开我们的小家");
  await p.waitForFunction(() => location.hash === "");
  await p.evaluate(async () => {
    await navigator.serviceWorker.ready;
    const manifest = await (await fetch("/manifest.webmanifest")).json();
    if (manifest.display !== "standalone") throw Error("standalone");
    for (const icon of manifest.icons) {
      const img = new Image();
      img.src = icon.src;
      await img.decode();
      if (img.naturalWidth + "x" + img.naturalHeight !== icon.sizes)
        throw Error("icon");
    }
  });
  await p.locator("nav").waitFor();
  assert(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  return p;
}
const categories = ["双人日记", "问答", "信件", "收藏"];
async function capture(page, name) {
  await page.screenshot({
    path: "/tmp/story-" + name + ".png",
    animations: "disabled",
  });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
}
async function poster(p) {
  await click(p, "导出纪念卡");
  const img = p.getByRole("img", { name: "纪念卡预览", exact: true });
  await img.waitFor();
  assert(
    await img.evaluate(async (el) => {
      await el.decode();
      return el.naturalWidth === 1440;
    }),
  );
  await capture(p, "导出");
  await close(p);
}
try {
  const a = await open(1, 390, 844),
    b = await open(2, 360, 780);
  for (const page of [a, b]) {
    await page.screenshot({
      path: page === a ? "/tmp/day-ui.png" : "/tmp/day-b.png",
    });
    await page
      .locator(".actor img")
      .evaluateAll((els) => Promise.all(els.map((img) => img.decode())));
    for (const part of [".rig-sprite .sprite-in", ".rig-sprite .ground"]) {
      assert(
        await page
          .locator(part)
          .evaluateAll((els) =>
            els.length >= 2 &&
            els.every((el) =>
              el
                .getAnimations()
                .some((animation) => animation.playState === "running"),
            ),
          ),
      );
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(
      await page
        .locator(".scene")
        .evaluate((el) => el.getAnimations({ subtree: true }).length),
      0,
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.locator(".actions").scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    assert(
      await page
        .locator(".actions")
        .evaluate(
          (el) =>
            el.getBoundingClientRect().bottom <=
            document.querySelector("nav").getBoundingClientRect().top,
        ),
    );
  }
  await a.locator(".scene").evaluate((el) =>
    el.getAnimations({ subtree: true }).forEach((animation) => {
      animation.pause();
      animation.currentTime = 3400;
    }),
  );
  await a.screenshot({ path: "/tmp/day-flower.png" });
  await a.evaluate(() => window.scrollTo(0, 0));
  await click(a, "回忆");
  await a.evaluate(() => window.scrollTo(0, 0));
  await capture(a, "empty-calendar");
  for (const tab of categories) {
    await click(a, tab);
    await a.waitForFunction(() => document.querySelector(".empty") || document.querySelector(".prints") || document.body.innerText.includes("加载更早的记录"));
    await capture(a, "empty-" + tab);
  }
  await click(a, "今天");
  await a.evaluate(() => window.scrollTo(0, 0));
  await click(a, "送个抱抱");
  await click(a, "抱抱");
  await a.locator(".hero .embrace").waitFor();
  await sync(b);
  await click(b, "收到一个抱抱");
  await b.locator(".sheet .embrace").waitFor();
  await b
    .locator(".sheet .scene")
    .screenshot({ path: "/tmp/day-hug.png", animations: "disabled" });
  await click(b, "收下");
  await b.locator(".sheet").waitFor({ state: "hidden" });
  await a.getByText("留下今天").click();
  await a.locator("input[type=file]").setInputFiles("public/192.png");
  await type(a, "阳光正好");
  await click(a, "保存这一天");
  await a.locator(".shot.written img").waitFor();
  await sync(b);
  await b.locator(".shot.written img").click();
  await poster(b);
  await click(a, "问一问");
  await capture(a, "提问");
  await click(a, "默契问答");
  await click(a, "随机抽题");
  await a.waitForFunction(
    () => document.querySelector("textarea").value.length > 0,
  );
  await type(a, "明天去哪里？");
  await click(a, "送出问题");
  await click(a, "明天去哪里？");
  await type(a, "公园");
  await click(a, "提交答案");
  await a.locator(".sheet").waitFor({ state: "hidden" });
  await sync(b);
  await click(b, "明天去哪里？");
  assert(!(await b.content()).includes("公园"));
  await type(b, "海边");
  await click(b, "提交答案");
  await b.getByText("公园", { exact: true }).waitFor();
  await click(b, "收藏");
  await b.getByText("已收藏", { exact: true }).waitFor();
  await poster(b);
  await click(a, "写封信");
  await type(a, "未来的你");
  await capture(a, "写信");
  await click(a, "预览信件");
  await click(a, "封存这封信");
  await a
    .getByText(/已封存 1 封信/)
    .first()
    .click();
  await a.locator(".sheet .link").click();
  await click(a, "撤回这封信");
  await click(a, "和好卡");
  await capture(a, "和好");
  await click(a, "送出和好卡");
  await a.getByText("等待对方回应").waitFor();
  await sync(b);
  await click(b, "收到一张和好卡");
  await click(b, "好啦，抱抱我");
  await b.evaluate(() => window.scrollTo(0, 0));
  await click(b, "报个心情");
  await capture(b, "心情");
  await b.locator(".choices button").first().click();
  await click(b, "更新心情");
  await click(b, "回忆");
  await b.locator(".calendar").waitFor();
  await click(b, "去年的今天");
  await click(b, "补记一天");
  await capture(b, "补记");
  assert.equal(await b.locator(".upload input").isVisible(), false);
  assert(await b.locator(".upload").evaluate((el) => el.offsetHeight <= 65));
  await type(b, "好久以前");
  await click(b, "保存这一天");
  await b.getByText("好久以前").waitFor();
  await click(b, "回到今天");
  await b.locator(".toast").waitFor({ state: "hidden" });
  await b.screenshot({ path: "/tmp/day-calendar.png" });
  const serverNow = await a.evaluate(
    async () => (await (await fetch("/api/state")).json()).now,
  );
  assert.equal(
    await a.evaluate(
      async (due) =>
        (
          await fetch("/api/letters", {
            method: "POST",
            headers: { "X-Home": "1", "Content-Type": "application/json" },
            body: JSON.stringify({ body: "明信片", due }),
          })
        ).status,
      serverNow + 2,
    ),
    200,
  );
  await b.waitForTimeout(2200);
  await sync(b);
  await click(b, "有一封信等你拆开");
  await b.getByText("明信片").waitFor();
  await poster(b);
  await sync(b);
  assert.equal(await b.getByText("有一封信等你拆开").count(), 0);
  await click(b, "回忆");
  for (const tab of categories) {
    await click(b, tab);
    const card = b.locator(".timeline button").first();
    await card.waitFor();
    await capture(b, tab);
    await card.click();
    await b.locator(".sheet").waitFor();
    await capture(b, tab + "详情");
    await close(b);
  }
  await click(b, "日历");
  await click(b, "上个月");
  await click(b, "下个月");
  await click(b, "回到今天");
  await click(b, "今天");
  await click(b, "设置");
  const toggle = b.getByRole("switch", { name: "手机提醒" });
  await b.getByText("此环境暂未启用手机推送，站内提醒照常显示。").waitFor();
  assert(await toggle.isDisabled());
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  await capture(b, "设置");
  // Simulate a server subscription whose browser record is missing.
  const methods = [];
  await b.route("**/api/push", route => {
    methods.push(route.request().method());
    return route.fulfill({ json: { publicKey: "AA", subscribed: true } });
  });
  await b.evaluate(() => {
    Object.defineProperty(window, "Notification", { value: {
      permission: "granted", requestPermission: async () => "granted"
    }});
    const sub = { toJSON: () => ({}), unsubscribe: async () => true };
    navigator.serviceWorker.getRegistration = async () => ({
      active: true, pushManager: {
        getSubscription: async () => null, subscribe: async () => sub
      }
    });
  });
  await click(b, "重新检查");
  await b.getByText("重新开启", { exact: true }).waitFor();
  assert.deepEqual(methods, ["GET"]);
  await toggle.click();
  await b.getByText("已开启", { exact: true }).waitFor();
  await toggle.click();
  await b.getByText("已关闭，站内提醒保留。").waitFor();
  assert.deepEqual(methods, ["GET", "PUT", "DELETE"]);
  await b.unroute("**/api/push");
  await b.locator("input[type=date]").first().fill("2024-02-29");
  await click(b, "保存日期");
  await b.getByText(/我们已经相爱/).waitFor();
  await sync(a);
  await a.getByText(/我们已经相爱/).waitFor();
  await b.goto(url + "/?notice=" + encodeURIComponent("信件"));
  await b.getByRole("button", { name: "信件", pressed: true }).waitFor();
  await b.locator(".timeline button").first().click();
  await b.getByText("明信片").waitFor();
  assert.deepEqual(errors, []);
  console.log("Two mobile sessions passed");
} finally {
  await browser.close();
}
