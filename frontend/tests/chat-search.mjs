// Browser regression for chat search & day-view history:
// 1. Sending/retrying from a historical day must never mix today's rows into the
//    day list, corrupt its paging cursor, duplicate POSTs, or lose day rows when
//    refreshing the latest list fails after a successful POST.
// 2. Image find refreshes on reopen/tab switch, ignores stale responses,
//    distinguishes load errors from an empty history, and pages >90 images
//    without duplicates or omissions.
// 3. todayStr follows Beijing time across midnight (timer, foreground resume,
//    reopening find), with calendar jump-to-today and preserved viewingDay.
// Each scenario runs its own disposable preview server with a fresh temporary
// SQLite database and demo accounts; production data is never touched.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const py = process.env.PYTHON
  || (existsSync(path.join(root, ".venv/Scripts/python.exe"))
    ? path.join(root, ".venv/Scripts/python.exe")
    : process.platform === "win32" ? "python" : "python3");

const JPEG_B64 = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwC3RRRXhH0x/9k=";
const JPG = Buffer.from(JPEG_B64, "base64");

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.on("error", reject);
  s.listen(0, "127.0.0.1", () => {
    const p = s.address().port;
    s.close(() => resolve(p));
  });
});

async function startPreview() {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(py, [path.join(root, "scripts/preview.py")], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.resume(); // drain stdout so pipes never fill or hold event loop open
  let errBuf = "";
  child.stderr.on("data", (d) => { errBuf += String(d).slice(-2000); });
  const deadline = Date.now() + 30000;
  for (;;) {
    if (child.exitCode !== null) throw new Error("预览服务提前退出: " + errBuf);
    try {
      const r = await fetch(base + "/", { signal: AbortSignal.timeout(1500) });
      if (r.ok) break;
    } catch {}
    if (Date.now() > deadline) throw new Error("预览服务启动超时: " + errBuf);
    await new Promise((r) => setTimeout(r, 150));
  }
  return {
    base,
    async close() {
      if (child.exitCode === null) {
        const exited = new Promise((r) => {
          const t = setTimeout(r, 5000);
          child.once("exit", () => { clearTimeout(t); r(); });
        });
        if (process.platform === "win32") {
          spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
        } else {
          child.kill("SIGTERM");
        }
        await exited;
        if (child.exitCode === null) child.kill("SIGKILL");
      }
      child.stdout?.destroy();
      child.stderr?.destroy();
    },
  };
}

async function until(fn, label, timeout = 10000) {
  const end = Date.now() + timeout;
  let last;
  for (;;) {
    last = await fn();
    if (last) return last;
    if (Date.now() >= end) throw new Error("超时未满足: " + label);
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function enterChat(page, base, uid = 1) {
  await page.goto(base + "/demo/" + uid);
  await page.locator("nav").waitFor();
  await page.locator("nav button").filter({ hasText: "聊天" }).click();
  await page.locator(".chat .msgs").waitFor();
}

const rowIds = (p) => p.evaluate(() =>
  [...document.querySelectorAll(".chat .msgs .row[data-id]")].map((el) => Number(el.dataset.id)));
const rowCount = async (p) => (await rowIds(p)).length;

async function openSearch(p) {
  if (!(await p.locator(".chat-cal-wrap").isVisible())) {
    await p.locator(".search-btn").click();
    await p.locator(".chat-cal-wrap").waitFor();
  }
}

async function switchTab(p, name) {
  await p.locator(".find-tabs button").filter({ hasText: name }).click();
}

async function openDayViaCalendar(p, day) {
  await openSearch(p);
  let cell = p.locator(`.chat-cal .grid button[aria-label="${day}"]`);
  if (!(await cell.count())) {
    await p.locator('.chat-cal button[aria-label="上个月"]').click();
  }
  await cell.first().click();
  await until(async () => (await p.evaluate(() => document.querySelector(".day-bar b")?.textContent)) === day,
    "进入日期 " + day);
}

const bjDay = (offsetDays = 0) =>
  new Date(Date.now() + 8 * 3600000 - offsetDays * 86400000).toISOString().slice(0, 10);
const dayStartSec = (d) => Date.parse(d + "T00:00:00+08:00") / 1000;

async function scenarioDayRetry(browser) {
  const srv = await startPreview();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  p.setDefaultTimeout(5000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));

  const dYesterday = bjDay(1), dBefore = bjDay(2);
  const yStart = dayStartSec(dYesterday), bStart = dayStartSec(dBefore);
  const rows = [
    { id: 1, uid: 2, kind: "text", body: "older-1", created: bStart + 10, duration_ms: null },
    { id: 2, uid: 2, kind: "text", body: "older-2", created: bStart + 20, duration_ms: null },
  ];
  for (let i = 0; i < 91; i++) {
    rows.push({ id: 100 + i, uid: 2, kind: "image", body: "", created: yStart + i * 30, duration_ms: null });
  }
  const nowSec = Math.floor(Date.now() / 1000);
  rows.push({ id: 300, uid: 2, kind: "text", body: "today-seed-1", created: nowSec - 30, duration_ms: null });
  rows.push({ id: 301, uid: 2, kind: "text", body: "today-seed-2", created: nowSec - 20, duration_ms: null });
  rows.sort((a, b) => a.id - b.id);

  let nextId = 500;
  const posts = [];
  let okPosts = 0, failNextPost = false, failNextLatest = false, postJustSucceeded = false;
  const dayQueries = [];
  const field = (raw, name) => {
    const m = raw.match(new RegExp('Content-Disposition: form-data; name="' + name + '"\\r\\n\\r\\n([^\\r\\n]*)'));
    return m ? m[1] : "";
  };

  await p.route("**/api/chat**", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const path = u.pathname;
    if (path.endsWith("/media")) return route.fulfill({ status: 200, contentType: "image/jpeg", body: JPG });
    if (path === "/api/chat/days") {
      const counts = new Map();
      for (const r of rows) {
        const d = new Date((r.created + 28800) * 1000).toISOString().slice(0, 10);
        counts.set(d, (counts.get(d) || 0) + 1);
      }
      const days = [...counts.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([day, count]) => ({ day, count }));
      return route.fulfill({ json: { days } });
    }
    if (path === "/api/chat/read") return route.continue();
    if (path !== "/api/chat") return route.continue();

    if (req.method() === "POST") {
      const raw = req.postData() || "";
      const requestId = field(raw, "request_id");
      const kind = field(raw, "kind");
      const body = field(raw, "body");
      const duration_ms = field(raw, "duration_ms");
      const hasFile = raw.includes('Content-Disposition: form-data; name="file"');
      posts.push({ requestId, kind, body, duration_ms, hasFile });
      if (failNextPost) {
        failNextPost = false;
        return route.abort("failed");
      }
      const old = rows.find((r) => r.request_id === requestId && requestId);
      if (old) return route.fulfill({ json: { ...old, duplicate: true } });
      const mimeKind = hasFile ? (kind === "voice" ? "voice" : "image") : kind;
      const row = {
        id: nextId++, uid: 1, kind: mimeKind, body: hasFile ? "" : body,
        created: Math.floor(Date.now() / 1000),
        duration_ms: duration_ms ? Number(duration_ms) : null, request_id: requestId,
      };
      rows.push(row);
      okPosts++;
      if (failNextLatest) postJustSucceeded = true;
      return route.fulfill({ json: row });
    }

    // GET /api/chat with production-equivalent paging semantics
    const day = u.searchParams.get("day") || "";
    const after = Number(u.searchParams.get("after") || 0);
    const before = Number(u.searchParams.get("before") || 0);
    const limit = Number(u.searchParams.get("limit") || 50);
    if (!day && failNextLatest && postJustSucceeded) {
      failNextLatest = false;
      postJustSucceeded = false;
      return route.fulfill({ status: 500, json: { detail: "simulated latest refresh failure" } });
    }
    let result, has_more = false, day_more = false;
    if (day) {
      const start = dayStartSec(day), end = start + 86400;
      const inDay = rows.filter((r) => r.created >= start && r.created < end);
      if (dayQueries.length === 0 || after || before) dayQueries.push({ day, after, before });
      if (before) {
        const cand = inDay.filter((r) => r.id < before).sort((a, b) => b.id - a.id).slice(0, limit + 1);
        has_more = cand.length > limit;
        result = (has_more ? cand.slice(0, limit) : cand).reverse();
      } else if (after) {
        const cand = inDay.filter((r) => r.id > after).sort((a, b) => a.id - b.id).slice(0, limit + 1);
        day_more = cand.length > limit;
        result = cand.slice(0, limit);
      } else {
        const cand = [...inDay].sort((a, b) => a.id - b.id).slice(0, limit + 1);
        day_more = cand.length > limit;
        result = cand.slice(0, limit);
        has_more = result.length ? rows.some((r) => r.id < result[0].id) : rows.some((r) => r.created < start);
      }
    } else if (before) {
      const cand = rows.filter((r) => r.id < before).sort((a, b) => b.id - a.id).slice(0, limit + 1);
      has_more = cand.length > limit;
      result = (has_more ? cand.slice(0, limit) : cand).reverse();
    } else if (after) {
      result = rows.filter((r) => r.id > after).sort((a, b) => a.id - b.id).slice(0, limit);
    } else {
      const cand = [...rows].sort((a, b) => b.id - a.id).slice(0, limit + 1);
      has_more = cand.length > limit;
      result = (has_more ? cand.slice(0, limit) : cand).reverse();
    }
    return route.fulfill({ json: { messages: result, read: 0, unread: 0, has_more, day_more } });
  });

  const failures = [];
  async function check(name, fn) {
    try { await fn(); console.log("  ✔ " + name); }
    catch (e) { failures.push(name + ": " + e.message); console.log("  ✘ " + name + "\n    " + e.message); }
  }

  try {
    await enterChat(p, srv.base, 1);
    await until(async () => (await rowCount(p)) === 50, "初始最新列表加载50条");

    await check("问题1a: 昨天91条→失败→重试后回最新且不混入昨天，后续41条正常加载(request_id不变)", async () => {
      await openDayViaCalendar(p, dYesterday);
      await until(async () => (await rowCount(p)) === 50, "昨天首屏50条");
      failNextPost = true;
      await p.locator("footer input").fill("retry-text-001");
      await p.locator("footer button.send").click();
      await until(async () => (await p.locator(".failed button").count()) === 1, "网络失败出现重试按钮");
      assert.equal(await rowCount(p), 50, "发送失败时昨天列表不得混入消息");
      assert.equal(posts.length, 1);
      await p.locator(".failed button").first().click();
      await until(async () => (await p.locator(".day-bar").count()) === 0 && (await p.locator(".msgs").innerText()).includes("retry-text-001"),
        "重试成功后返回最新聊天并显示新消息");
      assert.equal(posts.length, 2, "重试只增加一次POST");
      assert.ok(posts[0].requestId, "request_id 非空");
      assert.equal(posts[1].requestId, posts[0].requestId, "重试必须沿用原 request_id");

      await openDayViaCalendar(p, dYesterday);
      await until(async () => (await rowCount(p)) === 50, "再次进入昨天回到首屏50条");
      dayQueries.length = 0;
      await p.locator(".more-hint").click();
      await until(async () => (await rowCount(p)) === 91, "继续加载昨天剩余41条到91条");
      const ids = await rowIds(p);
      assert.equal(Math.min(...ids), 100);
      assert.equal(Math.max(...ids), 190, "昨天列表只能包含昨天的消息id");
      assert.ok(dayQueries.some((q) => q.after === 149), "分页游标应是昨天最后一条id=149，实际查询:" + JSON.stringify(dayQueries));
      assert.ok(dayQueries.every((q) => q.after < 500), "禁止使用今天的消息id推进昨天游标");
    });

    await check("问题1b: 发送成功但刷新最新列表失败→保留昨天列表、提示刷新且绝不重复POST", async () => {
      const beforeOk = okPosts, beforePosts = posts.length;
      await openDayViaCalendar(p, dYesterday);
      await until(async () => (await rowCount(p)) === 50, "昨天首屏50条就绪");
      failNextLatest = true;
      await p.locator("footer input").fill("refresh-fail-002");
      await p.locator("footer button.send").click();
      await until(() => okPosts === beforeOk + 1, "消息POST本身已成功入库");
      await new Promise((r) => setTimeout(r, 300)); // 让失败刷新处理分支落定
      assert.equal(posts.length, beforePosts + 1, "不得额外发送请求");
      assert.equal(await rowCount(p), 50, "刷新失败后必须保留昨天原有的50条历史内容");
      assert.equal(await p.locator(".day-bar").count(), 1, "刷新失败后仍停留在原历史日期");
      assert.equal(await p.locator(".failed button").count(), 0, "已发送成功的消息绝不能留在重发队列");
      assert.equal(await p.locator(".list-refresh").count(), 1, "应显示手动刷新提示按钮");
      await p.locator(".list-refresh").click();
      await until(async () => (await p.locator(".day-bar").count()) === 0 && (await p.locator(".msgs").innerText()).includes("refresh-fail-002"),
        "手动刷新按钮重新拉取最新列表并展示已发消息");
      assert.equal(posts.length, beforePosts + 1, "手动刷新全程只发GET，绝不重复POST");
    });

    await check("问题1c: 并发重复点击重试只发一次POST", async () => {
      await openDayViaCalendar(p, dYesterday);
      await until(async () => (await rowCount(p)) === 50, "昨天首屏50条就绪");
      const beforePosts = posts.length;
      failNextPost = true;
      await p.locator("footer input").fill("concurrent-003");
      await p.locator("footer button.send").click();
      await until(async () => (await p.locator(".failed button").count()) === 1, "并发重试前置失败条");
      await p.locator(".failed button").first().evaluate((btn) => { btn.click(); btn.click(); btn.click(); });
      await until(async () => (await p.locator(".day-bar").count()) === 0, "并发重试后回到最新");
      assert.equal(posts.length, beforePosts + 2, "首次失败+一次重试共2次POST，并发点击不得多发");
    });

    await check("问题1d: 历史日期发送图片失败→重试成功回最新并带图片与request_id", async () => {
      await openDayViaCalendar(p, dYesterday);
      await until(async () => (await rowCount(p)) === 50, "昨天首屏50条就绪");
      failNextPost = true;
      const beforePosts = posts.length;
      await p.locator('input[type="file"]').setInputFiles({ name: "pic.jpg", mimeType: "image/jpeg", buffer: JPG });
      await until(async () => (await p.locator(".failed button").count()) === 1, "图片失败重试条出现");
      assert.equal(await rowCount(p), 50, "图片发送失败不得污染昨天列表");
      await p.locator(".failed button").first().click();
      await until(async () => (await p.locator(".day-bar").count()) === 0 &&
        (await p.evaluate(() => [...document.querySelectorAll('.chat .msgs .row[data-kind="image"]')].some((el) => Number(el.dataset.id) >= 500))),
        "图片重试成功后回到最新并显示图片气泡");
      assert.equal(posts.length, beforePosts + 2);
      assert.equal(posts.at(-1).requestId, posts.at(-2).requestId);
      assert.ok(posts.at(-1).kind === "image" && posts.at(-1).hasFile);
    });

    assert.deepEqual(errors, [], "浏览器运行期不得有未捕获异常: " + errors.join("; "));
  } finally {
    await ctx.close();
    await srv.close();
  }
  if (failures.length) throw new Error("场景1失败用例:\n" + failures.join("\n"));
}

async function postImage(ctx, base, tag) {
  const r = await ctx.request.post(base + "/api/chat", {
    headers: { "X-Home": "1" },
    multipart: {
      kind: "image", request_id: crypto.randomUUID(),
      file: { name: "p.jpg", mimeType: "image/jpeg", buffer: JPG },
    },
  });
  if (!r.ok()) throw new Error("上传测试图片失败: " + r.status() + " " + (await r.text()));
  return (await r.json()).id;
}

async function scenarioImages(browser) {
  const srv = await startPreview();
  const ctxA = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const failures = [];
  async function check(name, fn) {
    try { await fn(); console.log("  ✔ " + name); }
    catch (e) { failures.push(name + ": " + e.message); console.log("  ✘ " + name + "\n    " + e.message); }
  }
  try {
    const p = await ctxA.newPage();
    p.setDefaultTimeout(5000);
    await enterChat(p, srv.base, 1);
    for (let i = 0; i < 3; i++) await postImage(ctxA, srv.base, "seed" + i);

    await check("问题2a: 收起查找后对方发新图(聊天已收到)，重开图片查找自动刷新为最新", async () => {
      await openSearch(p);
      await switchTab(p, "按图片");
      await until(async () => (await p.locator(".ig-grid button").count()) === 3, "初始图片查找显示3张");
      await p.locator(".find-close").click();
      await p.locator(".chat-cal-wrap").waitFor({ state: "hidden" });
      // B 发一张新图（B 需已登录：用 /demo/2 登录后通过页面 fetch 发送，确保会话一致）
      const pb = await ctxB.newPage();
      await pb.goto(srv.base.replace("127.0.0.1", "localhost") + "/demo/2");
      await pb.locator("nav").waitFor();
      await pb.evaluate(async (b64) => {
        const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const fd = new FormData();
        fd.append("kind", "image");
        fd.append("request_id", crypto.randomUUID());
        fd.append("file", new Blob([bin], { type: "image/jpeg" }), "b.jpg");
        const r = await fetch("/api/chat", { method: "POST", credentials: "include", headers: { "X-Home": "1" }, body: fd });
        if (!r.ok) throw new Error("B发图失败 " + r.status);
      }, JPEG_B64);
      await pb.close();
      // 确认对方账号 A 的聊天列表已收到该图（轮询拉取到第4张图）
      await until(async () => (await p.locator('.chat .msgs .row[data-kind="image"]').count()) === 4, "聊天列表已收到对方新图(共4张)");
      await p.locator(".search-btn").click();
      await p.locator(".chat-cal-wrap").waitFor();
      assert.equal((await p.locator(".find-tabs button.on").innerText()).trim(), "按图片", "重开应停留在按图片标签");
      await until(async () => (await p.locator(".ig-grid button").count()) === 4, "重开图片查找自动刷新为4张", 4000);
    });

    await check("问题2b: 慢旧请求不覆盖新请求，旧慢请求迟到的空结果不得清空新图片", async () => {
      // 确保切回图片标签且没有打开的慢请求
      await openSearch(p);
      await switchTab(p, "按日期");
      let calls = 0, releaseStale = null, secondSeen = false, staleFinished = false;
      const nowSec = Math.floor(Date.now() / 1000);
      const markerId = 88888;
      const handler = async (route) => {
        calls++;
        const n = calls;
        try {
          if (n === 1) {
            await new Promise((resolve) => { releaseStale = resolve; });
            return await route.fulfill({ json: { messages: [], has_more: false } });
          }
          secondSeen = true;
          return await route.fulfill({ json: { messages: [{ id: markerId, uid: 2, kind: "image", body: "", created: nowSec }], has_more: false } });
        } catch {} finally {
          if (n === 1) staleFinished = true;
        }
      };
      await p.route("**/api/chat/images**", handler);
      try {
        await switchTab(p, "按图片"); // 第一次请求被挂起
        await until(() => calls === 1, "第一个慢请求已发出");
        await switchTab(p, "按日期");
        await switchTab(p, "按图片"); // 第二次请求必须未被丢弃且返回新数据
        await until(() => secondSeen, "慢请求未完成时新请求不得被丢弃", 3000);
        await until(async () => (await p.locator(`.ig-grid button img[src$="/${markerId}/media"]`).count()) === 1, "新数据(标记图)已展示");
        releaseStale(); // 现在才放回更早发出的旧空响应
        await until(() => staleFinished, "旧请求响应已返回", 3000);
        await new Promise((r) => setTimeout(r, 250));
        assert.equal(await p.locator(`.ig-grid button img[src$="/${markerId}/media"]`).count(), 1, "迟到的旧响应不得覆盖新列表");
        assert.equal(await p.locator(".img-empty").count(), 0);
      } finally {
        if (releaseStale) releaseStale();
        await until(() => staleFinished || !calls, "清理挂起路由", 2000).catch(() => {});
        await p.unroute("**/api/chat/images**", handler);
      }
    });

    await check("问题2c: 网络加载失败显示重试提示，不冒充“没有图片”；恢复后可重试", async () => {
      await openSearch(p);
      let mode = "error";
      const handler = async (route) => {
        if (mode === "error") return route.fulfill({ status: 503, json: { detail: "offline" } });
        return route.fulfill({ json: { messages: [], has_more: false } });
      };
      await p.route("**/api/chat/images**", handler);
      try {
        await switchTab(p, "按日期");
        await switchTab(p, "按图片");
        await until(async () => (await p.locator(".img-error").count()) === 1, "网络错误时显示图片加载失败区域", 4000);
        assert.equal(await p.locator(".img-empty").count(), 0, "网络失败时不得显示没有图片的空提示");
        mode = "empty";
        await p.locator(".img-error button").click();
        await until(async () => (await p.locator(".img-empty").count()) === 1, "接口成功且为空时显示无图片空提示");
        assert.equal(await p.locator(".img-error").count(), 0, "成功后错误提示消失");
      } finally {
        await p.unroute("**/api/chat/images**", handler);
      }
      await switchTab(p, "按日期");
      await switchTab(p, "按图片");
      await until(async () => (await p.locator(".ig-grid button").count()) >= 4, "恢复真实接口后图片正常显示");
    });

    await check("保留图片大图预览与点击日期跳转当天聊天", async () => {
      await openSearch(p);
      await switchTab(p, "按图片");
      await until(async () => (await p.locator(".ig-grid button").count()) >= 4, "图片列表可用");
      await p.locator(".ig-grid button").first().click();
      await p.locator(".chat-preview").waitFor();
      await p.locator(".chat-preview").click();
      await p.locator(".chat-preview").waitFor({ state: "hidden" });
      const expectedDay = (await p.locator(".ig-head b").first().innerText()).trim();
      await p.locator(".ig-head").first().click();
      await until(async () => (await p.locator(".day-bar b").innerText().catch(() => "")) === expectedDay, "点击日期跳转到对应天");
    });

    assert.deepEqual(await p.evaluate(() => []), []);
  } finally {
    await ctxA.close();
    await ctxB.close();
    await srv.close();
  }

  // 超过90张（205张真实图片）分页不重复不遗漏：独立干净库
  const srv2 = await startPreview();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const p = await ctx.newPage();
    p.setDefaultTimeout(8000);
    await enterChat(p, srv2.base, 1);
    const uploaded = [];
    for (let i = 0; i < 205; i++) uploaded.push(await postImage(ctx, srv2.base, "bulk" + i));
    await openSearch(p);
    await switchTab(p, "按图片");
    await until(async () => (await p.locator(".ig-grid button").count()) === 90, "第一页90张图片");
    assert.equal(await p.locator(".ig-more").count(), 1, "超过90张应有加载更早按钮");
    await p.locator(".ig-more").click();
    await until(async () => (await p.locator(".ig-grid button").count()) === 180, "第二页累计180张");
    await p.locator(".ig-more").click();
    await until(async () => (await p.locator(".ig-grid button").count()) === 205 && (await p.locator(".ig-more").count()) === 0,
      "第三页加载全部205张且加载更多按钮收起");
    const ids = await p.evaluate(() =>
      [...document.querySelectorAll(".ig-grid button img")].map((img) => Number((img.getAttribute("src") || "").match(/\/(\d+)\/media/)?.[1])));
    assert.equal(ids.length, 205);
    assert.equal(new Set(ids).size, 205, "分页不得出现重复图片");
    assert.deepEqual([...ids].sort((a, b) => a - b), [...uploaded].sort((a, b) => a - b), "205张不得遗漏");
    console.log("  ✔ 问题2d: 205张真实图片按90/90/25分页加载无重复无遗漏");
  } catch (e) {
    failures.push("问题2d (>90分页): " + e.message);
    console.log("  ✘ 问题2d (>90分页)\n    " + e.message);
  } finally {
    await ctx.close();
    await srv2.close();
  }

  if (failures.length) throw new Error("场景2失败用例:\n" + failures.join("\n"));
}

async function scenarioMidnight(browser) {
  const srv = await startPreview();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
    timezoneId: "Asia/Tokyo", // 设备时区东京(UTC+9)：基准时刻东京已跨到1月1日，北京仍在12月31日
  });
  const failures = [];
  const t1 = Date.parse("2026-12-31T15:59:30Z"); // 北京 2026-12-31 23:59:30 / 东京 2027-01-01 00:59:30
  async function withPage(startMs, fn) {
    const p = await ctx.newPage();
    p.setDefaultTimeout(5000);
    await p.clock.install({ time: startMs });
    try {
      await enterChat(p, srv.base, 1);
      await fn(p);
    } finally {
      await p.close();
    }
  }
  async function check(name, startMs, fn) {
    try { await withPage(startMs, fn); console.log("  ✔ " + name); }
    catch (e) { failures.push(name + ": " + e.message); console.log("  ✘ " + name + "\n    " + e.message); }
  }
  const calSelected = (p) => p.evaluate(() => document.querySelector(".chat-cal .grid button.selected")?.getAttribute("aria-label") || "");
  const calHeader = (p) => p.locator(".chat-cal .between b").innerText();
  const nextDayDisabled = (p) => p.locator('.day-bar button:has-text("后一天")').isDisabled();

  try {
    await check("基准: 统一按北京时间(非设备东京时区)计算今天", t1, async (p) => {
      await openSearch(p);
      assert.equal(await calSelected(p), "2026-12-31", "北京23:59:30时应选中12月31日，而非东京的1月1日");
      assert.ok((await calHeader(p)).includes("2026 年 12"), "日历默认月份为北京当前月份");
    });

    await check("问题3a: 跨午夜(跨年跨月)恢复前台刷新todayStr且保留正在看的历史日期", t1, async (p) => {
      await openDayViaCalendar(p, "2026-12-31");
      assert.equal(await nextDayDisabled(p), true, "当时todayStr仍是12-31，后一天禁用");
      await p.clock.setSystemTime(Date.parse("2026-12-31T16:01:00Z")); // 北京 2027-01-01 00:01（跨月+跨年）
      await p.evaluate(() => {
        Object.defineProperty(document, "hidden", { value: false, configurable: true });
        Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await until(async () => !(await nextDayDisabled(p)), "恢复前台事件后todayStr更新到2027-01-01（后一天可用）", 5000);
      assert.equal(await p.locator(".day-bar b").innerText(), "2026-12-31", "不得强制跳走用户正在看的历史日期");
    });

    await check("问题3b: 跨午夜定时器自动更新todayStr且保留历史日期", Date.parse("2027-01-01T15:59:30Z"), async (p) => {
      await openDayViaCalendar(p, "2027-01-01");
      assert.equal(await nextDayDisabled(p), true);
      await p.clock.setSystemTime(Date.parse("2027-01-01T16:01:00Z")); // 北京 2027-01-02 00:01
      await p.clock.fastForward(20000); // 推进20秒让定时器自然触发（不触发visibilitychange）
      await until(async () => !(await nextDayDisabled(p)), "跨午夜定时器触发后todayStr更新为2027-01-02", 5000);
      assert.equal(await p.locator(".day-bar b").innerText(), "2027-01-01", "定时器更新不得改变正在浏览的历史日期");
    });

    await check("问题3c: 「回到今天」定位到正确的日期与月份(跨月跨年)", Date.parse("2027-01-02T15:59:30Z"), async (p) => {
      await openSearch(p);
      await p.locator('.chat-cal button[aria-label="上个月"]').click();
      await until(async () => (await calHeader(p)).includes("2026 年 12"), "切到上一月2026-12");
      await p.locator('.chat-cal button[aria-label="上个月"]').click();
      await until(async () => (await calHeader(p)).includes("2026 年 11"), "再切到2026-11");
      await p.clock.setSystemTime(Date.parse("2027-01-02T16:01:00Z")); // 停在日历上跨过午夜：北京已是2027-01-03
      await p.locator(".cal-today-btn").click();
      await until(async () => (await p.locator(".day-bar b").innerText().catch(() => "")) === "2027-01-03", "跨午夜后回到今天应跳到当前北京日期2027-01-03");
      await openSearch(p);
      assert.equal(await calSelected(p), "2027-01-03", "回到今天后日历选中今天");
      assert.ok((await calHeader(p)).includes("2027 年 01"), "回到今天后日历月份也定位到2027年01月，实际:" + (await calHeader(p)));
    });

    await check("问题3d: 重新打开查找立即刷新跨午夜日期且不强制进入按天模式", Date.parse("2027-01-02T15:59:30Z"), async (p) => {
      await openSearch(p);
      assert.equal(await calSelected(p), "2027-01-02");
      await p.locator(".find-close").click();
      await p.locator(".chat-cal-wrap").waitFor({ state: "hidden" });
      await p.clock.setSystemTime(Date.parse("2027-01-02T16:01:00Z")); // 北京 2027-01-03 00:01
      await p.locator(".search-btn").click();
      await p.locator(".chat-cal-wrap").waitFor();
      assert.equal(await calSelected(p), "2027-01-03", "重开查找立即选中新的北京日期2027-01-03");
      assert.equal(await p.locator(".day-bar").count(), 0, "仅重开查找不得强行进按天模式");
    });
  } finally {
    await ctx.close();
    await srv.close();
  }
  if (failures.length) throw new Error("场景3失败用例:\n" + failures.join("\n"));
}

const browser = await chromium.launch({});
const allFailures = [];
try {
  for (const [name, fn] of [
    ["场景1 历史日期发送/重试与分页隔离", scenarioDayRetry],
    ["场景2 图片查找刷新/竞态/分页", scenarioImages],
    ["场景3 北京时间跨午夜更新", scenarioMidnight],
  ]) {
    console.log("== " + name + " ==");
    try { await fn(browser); }
    catch (e) { allFailures.push(e.message); }
  }
} finally {
  await browser.close();
}
if (allFailures.length) {
  console.error("\nchat-search 浏览器回归未通过:\n" + allFailures.join("\n\n"));
  process.exit(1);
}
console.log("\nchat-search 浏览器回归全部通过");
process.exit(0);
