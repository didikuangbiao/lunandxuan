// Stage 2 (chat themes): voice seconds always visible, legacy voices
// backfill automatically when visible (no click, no autoplay, no bulk
// download), playback keeps total seconds with progress, and a new
// recording carries duration_ms that a retry reuses verbatim.
// Requires preview on 8037.
import { chromium } from "playwright";
import assert from "node:assert/strict";

const browser = await chromium.launch({
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
});
const errors = [];
async function enter(uid) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
    permissions: ["microphone"],
  });
  const p = await context.newPage();
  p.setDefaultTimeout(12000);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(uid === 1 ? "http://127.0.0.1:8037/demo/1" : "http://localhost:8037/demo/2");
  await p.locator("nav").waitFor();
  return p;
}
// Seed a real decodable WAV voice; durationMs=null simulates old client.
const seedVoice = (p, seconds, durationMs, corrupt = false) => p.evaluate(
  async ({ seconds, durationMs, corrupt }) => {
    let blob;
    if (corrupt) {
      blob = new Blob(["RIFFxxxxWAVEfmt not-real-audio"], { type: "audio/wav" });
    } else {
      const rate = 8000, n = Math.floor(rate * seconds);
      const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
      const wstr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
      wstr(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); wstr(8, "WAVEfmt ");
      v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
      v.setUint16(32, 2, true); v.setUint16(34, 16, true);
      wstr(36, "data"); v.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++)
        v.setInt16(44 + i * 2, Math.round(6000 * Math.sin(2 * Math.PI * 440 * i / rate)), true);
      blob = new Blob([buf], { type: "audio/wav" });
    }
    const fd = new FormData();
    fd.append("kind", "voice"); fd.append("body", "");
    fd.append("request_id", crypto.randomUUID());
    if (durationMs !== null) fd.append("duration_ms", String(durationMs));
    fd.append("file", blob, "v.wav");
    const r = await fetch("/api/chat", { method: "POST", credentials: "include", headers: { "X-Home": "1" }, body: fd });
    if (!r.ok) throw Error("seed " + r.status);
    return (await r.json()).id;
  }, { seconds, durationMs, corrupt });

try {
  const b = await enter(2);
  const corruptId = await seedVoice(b, 1, null, true);
  const storedId = await seedVoice(b, 1, 12000); // stored 12s label
  const legacy3Id = await seedVoice(b, 3, null);
  const legacy12Id = await seedVoice(b, 12, null);

  const a = await enter(1);
  const mediaHits = new Map();
  a.on("request", (req) => {
    const m = new URL(req.url()).pathname.match(/^\/api\/chat\/(\d+)\/media$/);
    if (m) mediaHits.set(Number(m[1]), (mediaHits.get(Number(m[1])) || 0) + 1);
  });
  await a.locator("nav button").filter({ hasText: "聊天" }).click();
  const sec = (id) => a.locator(`.chat .row[data-id="${id}"] .voice-sec`);
  const btn = (id) => a.locator(`.chat .row[data-id="${id}"] .voice-btn`);
  await sec(legacy12Id).waitFor();

  // Stored duration shows immediately and needs no media download.
  assert.equal(await sec(storedId).innerText(), "12″");
  assert.equal(await btn(storedId).getAttribute("aria-label"), "播放语音，12 秒");
  // Legacy voices fill in by themselves, without any click.
  await a.waitForFunction(
    (id) => document.querySelector(`.chat .row[data-id="${id}"] .voice-sec`)?.textContent === "3″",
    legacy3Id, { timeout: 12000 });
  await a.waitForFunction(
    (id) => document.querySelector(`.chat .row[data-id="${id}"] .voice-sec`)?.textContent === "12″",
    legacy12Id, { timeout: 12000 });
  assert.equal(mediaHits.get(storedId) || 0, 0, "stored duration: no media fetch");
  for (const id of [legacy3Id, legacy12Id])
    assert.ok((mediaHits.get(id) || 0) >= 1 && mediaHits.get(id) <= 2,
      `legacy ${id} resolved with <=2 media requests, got ${mediaHits.get(id)}`);
  // Corrupt legacy voice keeps placeholder + play entry, no fake seconds.
  await a.waitForTimeout(1500);
  assert.equal(await sec(corruptId).innerText(), "—″");
  assert.ok(await btn(corruptId).isEnabled());
  // Nothing auto-played while backfilling.
  assert.equal(await a.locator(".chat .voice-btn").filter({ hasText: "■" }).count(), 0);
  // Width tiers: 12s wider than 3s, bounded.
  const w3 = (await btn(legacy3Id).boundingBox()).width;
  const w12 = (await btn(legacy12Id).boundingBox()).width;
  assert.ok(w12 > w3 && w12 <= 196, `width tiers ${w3} < ${w12} <= 196`);

  // Playback: stop icon, progress bars colour in, total seconds stay.
  await btn(legacy3Id).click();
  await a.waitForFunction(
    (id) => document.querySelector(`.chat .row[data-id="${id}"] .voice-btn`)?.textContent.includes("■"),
    legacy3Id, { timeout: 8000 });
  assert.equal(await sec(legacy3Id).innerText(), "3″", "total seconds during play");
  assert.equal(await btn(legacy3Id).getAttribute("aria-label"), "停止语音，3 秒");
  await a.waitForFunction(
    (id) => document.querySelectorAll(`.chat .row[data-id="${id}"] .wave i.played`).length >= 1,
    legacy3Id, { timeout: 3000 });
  await btn(legacy3Id).click(); // stop
  await a.waitForFunction(
    (id) => document.querySelector(`.chat .row[data-id="${id}"] .voice-btn`)?.textContent.includes("▶"),
    legacy3Id, { timeout: 5000 });
  assert.equal(await sec(legacy3Id).innerText(), "3″", "total seconds after stop");

  // New recording: first POST fails, retry reuses file/duration/request_id.
  const attempts = [];
  await a.route("**/api/chat", async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const body = req.postData() || "";
    if (!body.includes('name="kind"\r\n\r\nvoice')) return route.continue();
    const grab = (name) => body.match(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]+)`))?.[1];
    attempts.push({ request_id: grab("request_id"), duration_ms: grab("duration_ms") });
    if (attempts.length === 1) return route.fulfill({ status: 500, body: "boom" });
    return route.continue();
  });
  const voiceRowsBefore = await a.locator('.chat .row[data-kind="voice"]').count();
  await a.locator(".chat footer button").first().click(); // voice mode
  const hold = a.locator(".chat .hold");
  await hold.waitFor();
  const box = await hold.boundingBox();
  await a.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await a.mouse.down();
  await a.waitForTimeout(1400);
  await a.mouse.up();
  await a.locator(".chat .failed button").waitFor({ timeout: 8000 });
  assert.equal(attempts.length, 1);
  await a.locator(".chat .failed button").click();
  await a.waitForFunction(
    (n) => document.querySelectorAll('.chat .row[data-kind="voice"]').length === n + 1,
    voiceRowsBefore, { timeout: 10000 });
  assert.equal(attempts.length, 2, "one failed attempt + one retry");
  assert.ok(attempts[0].request_id && attempts[0].request_id === attempts[1].request_id,
    "retry reuses request_id: " + JSON.stringify(attempts));
  assert.ok(attempts[0].duration_ms && attempts[0].duration_ms === attempts[1].duration_ms,
    "retry reuses duration_ms: " + JSON.stringify(attempts));
  const recordedMs = Number(attempts[0].duration_ms);
  assert.ok(recordedMs >= 800 && recordedMs <= 3000,
    `recorded duration near hold time, got ${recordedMs}ms`);
  const latest = await a.evaluate(async () => {
    const r = await fetch("/api/chat?limit=5", { credentials: "include" });
    const msgs = (await r.json()).messages;
    return msgs.filter((m) => m.kind === "voice").at(-1);
  });
  assert.equal(latest.duration_ms, recordedMs, "server stored the same duration");
  const newSec = await sec(latest.id).innerText();
  assert.ok(["1″", "2″", "3″"].includes(newSec), "new voice label " + newSec);

  assert.deepEqual(errors, []);
  console.log("Chat voice: legacy backfill, stored label, playback progress, recording retry passed");
} finally {
  await browser.close();
}
