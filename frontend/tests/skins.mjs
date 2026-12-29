import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch();
try {
  const p = await browser.newPage({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
  });
  p.setDefaultTimeout(6000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto("http://127.0.0.1:8037/demo/1");
  const tab = (i) => p.locator("body > nav button").nth(i).click();
  const dir = process.env.SKIN_SCREENSHOTS;
  async function check(id, page) {
    await p.waitForSelector('html[data-skin="' + id + '"] ' + page);
    await p.waitForTimeout(360);
    const v = await p.evaluate(() => [
      document.body.scrollWidth,
      innerWidth,
      document.querySelector("meta[name=theme-color]").content,
      getComputedStyle(document.documentElement)
        .getPropertyValue("--surface")
        .trim(),
    ]);
    assert.equal(v[2], v[3]);
    assert.notEqual(v[2], "#fcf0dd");
    assert.ok(v[0] <= v[1], id + " " + page + " " + v);
    if (dir) await p.screenshot({ path: dir + "/" + id + page + ".png" });
  }
  for (const id of "BCDEFA") {
    await tab(1);
    await p.locator(".capsule").click();
    await p.locator('.theme-card[data-theme="' + id + '"]').click();
    await p.locator("[data-theme-use]").click();
    await p.locator(".theme-overlay").waitFor({ state: "detached" });
    await check(id, ".chat");
    assert.equal(await p.locator(".capsule small,.sig,.plus-btn").count(), 0);
    assert.equal(
      await p.locator(".capsule").innerText(),
      await p.locator(".capsule-name").innerText(),
    );
    const [chooser] = await Promise.all([
      p.waitForEvent("filechooser"),
      p.locator(".photo-btn").click(),
    ]);
    assert.equal(await chooser.element().getAttribute("accept"), "image/*");
    await chooser.setFiles([]);
    await tab(0);
    await check(id, ".today");
    if (id === "F") {
      await p.reload();
      await check(id, ".today");
    }
    await tab(2);
    await check(id, ".memories");
    console.log(id + " three pages passed");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
