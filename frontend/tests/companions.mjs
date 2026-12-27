import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  channel: "chrome",
  args: [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
  ],
});
const errors = [];
const click = (p, name) =>
  p.getByRole("button", { name, exact: true }).first().click();
const shot = (p, name) =>
  p.screenshot({ path: "/tmp/together-" + name + ".png" });
async function enter(id) {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  p.setDefaultTimeout(8000);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto("http://127.0.0.1:8037/demo/" + id);
  await p.locator(".status").waitFor();
  return p;
}
try {
  const a = await enter(1),
    b = await enter(2);
  await a.locator(".status .online").waitFor();
  await click(a, "异地陪伴");
  await click(a, "♥ 发送心跳");
  await click(b, "异地陪伴");
  await b.getByText(/接住.*次心跳/).click();
  await click(a, "指尖相遇");
  await click(a, "邀请对方");
  await b.getByText(/去看星星/).click();
  for (const p of [a, b]) {
    const r = await p.locator(".sky").boundingBox();
    await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await p.mouse.down();
  }
  await a.locator(".sky em").first().waitFor();
  await a.waitForTimeout(350);
  await shot(a, "stars");
  for (const p of [a, b]) {
    await p.mouse.up();
    await click(p, "‹ 返回");
  }
  await click(a, "异地陪伴");
  await click(a, "双人卧室");
  await click(a, "我要睡啦");
  await a.getByText(/免打扰至/).waitFor();
  await shot(a, "bed");
  await click(a, "早安");
  await click(a, "看完啦");
  await click(a, "完成");
  await click(a, "异地陪伴");
  await click(a, "声音便利贴");
  await click(a, "录一段声音 · 最长 60 秒");
  await a.getByText("● 停止录音").waitFor();
  await a.waitForTimeout(600);
  await click(a, "● 停止录音");
  await a
    .locator('.companion audio[src^="blob:"]')
    .evaluate((audio) => audio.play());
  await click(a, "贴在小屋");
  await a.locator(".companion article audio").waitFor();
  await click(a, "完成");
  await b.reload();
  await click(b, "异地陪伴");
  await click(b, "声音便利贴");
  const voice = b.locator(".companion article audio").first();
  await voice.evaluate((audio) => audio.play());
  await voice.waitFor({ state: "detached" });
  await click(b, "完成");
  await click(b, "回忆");
  await click(b, "声音日记");
  await b.locator(".companion article audio").first().waitFor();
  await click(b, "完成");
  await click(b, "今天");
  for (const p of [a, b]) await click(p, "回家");
  async function room(name) {
    await click(a, "小屋生活");
    await click(a, name);
  }
  await room("我们的猫");
  await click(a, "接小猫回家");
  await click(a, "换装");
  await shot(a, "cat");
  await click(a, "完成");
  await room("爱情花园");
  await click(a, "种下花苗");
  await click(a, "浇水");
  await a.getByText("已浇水").first().waitFor();
  await shot(a, "garden");
  await click(a, "完成");
  await room("布置小屋");
  await click(a, "丁香紫");
  await a.locator('.sofa[data-style="3"]').waitFor();
  await a.getByLabel("布置位置").selectOption("shelf");
  await click(a, "绿植");
  await a.locator(".trinket").waitFor();
  await click(a, "完成");
  await room("惊喜礼物");
  await a.locator(".companion textarea").fill("今天的惊喜");
  await click(a, "藏好礼物");
  await b.evaluate(() => window.dispatchEvent(new Event("online")));
  await b.locator(".gift").first().waitFor();
  await shot(b, "room");
  await click(b, "发现礼物 · 沙发");
  await click(b, "拆开礼物");
  await b.getByText("今天的惊喜").waitFor();
  assert.deepEqual(errors, []);
  console.log("Two companion sessions passed");
} finally {
  await browser.close();
}
