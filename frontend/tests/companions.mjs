import { chromium } from "playwright";
import assert from "node:assert/strict";
// Anti-throttling flags: the sky visit poll runs every 100ms and the
// peer point expires after 2s, so a background/occluded page in a real
// headed Chrome (timer throttling, visibilitychange) starves the sync
// and .sky em never appears. That is an environment failure, and the
// sky checks below now say so instead of timing out silently.
// HEADED=1 reproduces against a visible browser window.
const browser = await chromium.launch({
  headless: !process.env.HEADED,
  args: [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
  ],
});
const errors = [];
const contexts = [];
const click = async (p, name) => {
  const btn = p.getByRole("button", { name, exact: true }).first();
  await btn.scrollIntoViewIfNeeded().catch(() => {});
  await btn.click();
};
const shot = (p, name) =>
  p.screenshot({ path: "/tmp/together-" + name + ".png" });
async function enter(id) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  contexts.push(context);
  await context.tracing.start({ screenshots: true, snapshots: true });
  const p = await context.newPage();
  // Actual-playback probe: count decoded buffers, started sources and
  // ended sources, so "a button appeared" can never pass for playback.
  await p.addInitScript(() => {
    window.__audioProbe = { decoded: 0, starts: 0, ended: 0, duration: 0 };
    const proto = window.AudioContext?.prototype;
    if (!proto) return;
    const decode = proto.decodeAudioData;
    proto.decodeAudioData = function (...args) {
      return decode.apply(this, args).then((buf) => {
        window.__audioProbe.decoded++;
        window.__audioProbe.duration = buf.duration;
        return buf;
      });
    };
    const create = proto.createBufferSource;
    proto.createBufferSource = function () {
      const src = create.call(this);
      const start = src.start.bind(src);
      src.start = (...args) => {
        window.__audioProbe.starts++;
        return start(...args);
      };
      src.addEventListener("ended", () => window.__audioProbe.ended++);
      return src;
    };
  });
  p.setDefaultTimeout(8000);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto("http://127.0.0.1:8037/demo/" + id);
  await p.locator(".status").waitFor();
  return p;
}
const probe = (p) => p.evaluate(() => ({ ...window.__audioProbe }));
async function waitProbe(p, key, above, label) {
  const deadline = Date.now() + 10000;
  let state;
  while (Date.now() < deadline) {
    state = await probe(p);
    if (state[key] > above) return state;
    await p.waitForTimeout(150);
  }
  throw Error(
    label + ": audio probe " + key + " never passed " + above +
      " (playback did not happen): " + JSON.stringify(state),
  );
}
// Click a keepsake wave player and prove sound actually played through
// to the end, with a decoded duration.
async function playKeepsake(p, label) {
  const btn = p.locator(".companion article .wave-btn").first();
  await btn.waitFor();
  assert.equal(await btn.getAttribute("aria-label"), "播放", label + " play label");
  const before = await probe(p);
  await btn.click();
  await waitProbe(p, "starts", before.starts, label);
  assert.equal(await btn.getAttribute("aria-label"), "暂停", label + " playing label");
  const after = await waitProbe(p, "ended", before.ended, label);
  assert(after.duration > 0.5, label + " decoded duration " + after.duration);
}
let a, b;
try {
  a = await enter(1);
  b = await enter(2);
  await a.locator(".status .online").waitFor();
  await click(a, "发送心跳");
  await b.reload(); await b.locator(".status").waitFor();
  await click(b, "未读消息");
  await b.getByText(/收到了心跳/).first().click();
  await click(a, "指尖相遇");
  await click(a, "邀请对方");
  await b.reload(); await b.locator(".status").waitFor();
  await click(b, "未读消息");
  await b.getByText(/邀你去看星星/).first().click();
  const skyState = (p) =>
    p.evaluate(() => {
      const trails = [...document.querySelectorAll(".sky b")].map(
        (el) => el.style.color,
      );
      return {
        hidden: document.hidden,
        visibility: document.visibilityState,
        mine: trails.filter((c) => c === "rgb(255, 225, 148)").length,
        peer: trails.filter((c) => c === "rgb(255, 173, 188)").length,
        em: document.querySelectorAll(".sky em").length,
        hint: document.querySelector(".stars p")?.textContent || "",
      };
    });
  const skyDiag = async (stage) =>
    stage +
    " a=" + JSON.stringify(await skyState(a)) +
    " b=" + JSON.stringify(await skyState(b));
  async function waitSky(p, key, label) {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if ((await skyState(p))[key] > 0) return;
      await p.waitForTimeout(150);
    }
    const s = await skyState(p);
    throw Error(
      (await skyDiag(label)) +
        (s.hidden
          ? " (page hidden: environment, not product)"
          : key === "mine"
            ? " (own touch never registered: input/timing)"
            : " (peer touch never synced: sync/environment)"),
    );
  }
  const skyBox = {};
  for (const [name, p] of [["a", a], ["b", b]]) {
    await p.bringToFront();
    const r = await p.locator(".sky").boundingBox();
    skyBox[name] = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    await p.mouse.move(skyBox[name].x, skyBox[name].y);
    await p.mouse.down();
  }
  // Both touch points registered locally, then synced to each other,
  // before the burst is expected. Each stage fails with its own cause.
  await waitSky(a, "mine", "sky a own touch");
  await waitSky(b, "mine", "sky b own touch");
  for (const [name, p] of [["a", a], ["b", b]])
    await p.mouse.move(skyBox[name].x + 3, skyBox[name].y, { steps: 3 });
  await waitSky(a, "peer", "sky a sees peer touch");
  await waitSky(b, "peer", "sky b sees peer touch");
  for (const [name, p] of [["a", a], ["b", b]])
    await p.mouse.move(skyBox[name].x, skyBox[name].y, { steps: 3 });
  try {
    await a.locator(".sky em").first().waitFor({ timeout: 8000 });
  } catch {
    throw Error(
      (await skyDiag("sky burst never fired")) +
        " (both touches synced but no burst: product)",
    );
  }
  assert.equal(await a.locator(".sky em").count(), 32, "burst particles");
  await a.waitForTimeout(350);
  await shot(a, "stars");
  for (const p of [a, b]) {
    await p.mouse.up();
    await click(p, "‹ 返回");
  }
  await click(a, "双人卧室");
  await click(a, "我要睡啦");
  await a.getByText(/免打扰至/).waitFor();
  await shot(a, "bed");
  await click(a, "早安");
  await click(a, "看完啦");
  await click(a, "完成");
  await click(a, "声音日记");
  await click(a, "录一段声音 · 最长 60 秒");
  await a.getByText("● 停止录音").waitFor();
  await a.waitForTimeout(1600);
  await click(a, "● 停止录音");
  await a.getByText("重新录音").waitFor();
  // Sender preview must actually play, not just show a button.
  const previewBefore = await probe(a);
  await click(a, "▶ 试听录音");
  await a.getByText("■ 暂停").waitFor();
  await waitProbe(a, "starts", previewBefore.starts, "sender preview");
  const previewAfter = await waitProbe(a, "ended", previewBefore.ended, "sender preview");
  assert(previewAfter.duration > 0.5, "preview duration " + previewAfter.duration);
  await click(a, "保存声音日记");
  // Sender plays the saved keepsake back.
  await playKeepsake(a, "sender saved playback");
  assert.equal(await a.getByRole("button", { name: "转成文字" }).count(), 0);
  await click(a, "完成");
  // Receiver actually plays it.
  await b.reload(); await b.locator(".status").waitFor(); await b.evaluate(()=>window.scrollTo(0,0));
  await click(b, "声音日记");
  await playKeepsake(b, "receiver playback");
  assert.equal(await b.getByRole("button", { name: "转成文字" }).count(), 0);
  await click(b, "完成");
  // And it still plays after a refresh.
  await b.reload(); await b.locator(".status").waitFor(); await b.evaluate(()=>window.scrollTo(0,0));
  await click(b, "声音日记");
  await playKeepsake(b, "receiver playback after refresh");
  await click(b, "完成");
  await click(b, "回忆");
  await b.locator(".calendar").waitFor();
  await click(b, "今天");
  for (const p of [a, b]) await click(p, "回家");
  async function room(name) {
    await a.locator(".life-entry").click();
    await click(a, name);
  }
  await room("我们的猫");
  await click(a, "接小熊回家");
  await click(a, "换装");
  await shot(a, "cat");
  await click(a, "完成");
  await room("爱情花园");
  await a.locator(".plot button.empty").first().click();
  await a.locator(".plot button.flower").first().click();
  await a.getByText("已浇水").first().waitFor();
  await shot(a, "garden");
  await click(a, "回到小屋 ✕");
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
  for (const c of contexts) await c.tracing.stop();
} catch (e) {
  for (let i = 0; i < contexts.length; i++)
    await contexts[i].tracing
      .stop({ path: "/tmp/together-trace-" + i + ".zip" })
      .catch(() => {});
  for (const [name, page] of [["a", a], ["b", b]])
    if (page)
      await page
        .screenshot({ path: "/tmp/together-fail-" + name + ".png" })
        .catch(() => {});
  console.error("companions failure traces: /tmp/together-trace-*.zip");
  throw e;
} finally {
  await browser.close();
}
