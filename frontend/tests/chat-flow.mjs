import test from "node:test";
import assert from "node:assert/strict";
import { buildChatForm, ChatSender } from "../src/chatSend.ts";
import { beijingDay, mergeImagePage } from "../src/chatSearch.ts";
import { ChatSync } from "../src/chatSync.ts";

const m = (id, uid = 2, kind = "text") => ({ id, uid, kind, body: kind === "text" ? "m" + id : "", created: 1000 + id, duration_ms: null });

test("buildChatForm: 文字/图片/语音都携带 request_id，语音保留 duration_ms，媒体携带文件", async () => {
  const t = buildChatForm({ kind: "text", body: "你好", id: "req-text-0001" });
  assert.equal(t.get("kind"), "text");
  assert.equal(t.get("body"), "你好");
  assert.equal(t.get("request_id"), "req-text-0001");
  assert.equal(t.get("duration_ms"), null);
  assert.equal(t.get("file"), null);

  const img = new File(["jpegbytes"], "p.jpg", { type: "image/jpeg" });
  const fi = buildChatForm({ kind: "image", body: "", file: img, id: "req-img-0001" });
  assert.equal(fi.get("kind"), "image");
  assert.equal(fi.get("request_id"), "req-img-0001");
  assert.equal(fi.get("file"), img);

  const vf = new File(["webmbytes"], "v.webm", { type: "audio/webm" });
  const fv = buildChatForm({ kind: "voice", body: "", file: vf, id: "req-voice-001", duration_ms: 2345 });
  assert.equal(fv.get("kind"), "voice");
  assert.equal(fv.get("request_id"), "req-voice-001");
  assert.equal(fv.get("duration_ms"), "2345");
  assert.equal(fv.get("file"), vf);
});

test("ChatSender: 并发重复提交同一 request_id 只 POST 一次；不同消息并发互不影响", async () => {
  let calls = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const sender = new ChatSender(async (snap) => {
    calls++;
    if (snap.kind === "voice") await gate; // voice upload slower than text
    return true;
  });
  const voice = { kind: "voice", body: "", file: new File(["x"], "v.webm", { type: "audio/webm" }), id: "voice-req-1", duration_ms: 1500 };
  const text = { kind: "text", body: "并行文字", id: "text-req-1" };
  const p1 = sender.submit(voice);
  const p2 = sender.submit(voice);
  const p3 = sender.submit(voice);
  const pt = sender.submit(text);
  assert.equal(await pt, "sent", "不同request_id不受在途请求阻塞");
  assert.equal(await p2, "busy");
  assert.equal(await p3, "busy");
  release();
  assert.equal(await p1, "sent");
  assert.equal(calls, 2, "3次并发语音提交只触发1次POST，加并行文字共2次");
  assert.equal(await sender.submit(voice), "sent", "已成功过的request_id直接返回sent");
  assert.equal(calls, 2, "成功后再次提交不重复发POST");
});

test("ChatSender: 文字/图片/语音失败后重试沿用同一 request_id，成功后不再重发", async () => {
  const seenIds = [];
  let attempt = 0;
  const sender = new ChatSender(async (snap) => {
    attempt++;
    seenIds.push(snap.id);
    return attempt % 2 === 1 ? false : true; // 第一次失败、重试成功
  });
  for (const snap of [
    { kind: "text", body: "t", id: "rid-text-12345" },
    { kind: "image", body: "", file: new File(["i"], "a.jpg", { type: "image/jpeg" }), id: "rid-img-123456" },
    { kind: "voice", body: "", file: new File(["v"], "a.webm", { type: "audio/webm" }), id: "rid-voice-1234", duration_ms: 1200 },
  ]) {
    assert.equal(await sender.submit(snap), "failed");
    assert.equal(await sender.submit(snap), "sent");
    assert.equal(await sender.submit(snap), "sent");
  }
  assert.equal(seenIds.length, 6, "每条消息只发首次+1次重试共2次");
  assert.deepEqual(seenIds, [
    "rid-text-12345", "rid-text-12345",
    "rid-img-123456", "rid-img-123456",
    "rid-voice-1234", "rid-voice-1234",
  ], "每次重试都必须使用原 request_id");
});

test("历史日期列表与实时列表使用独立 ChatSync 时游标互不污染", () => {
  const live = new ChatSync(), day = new ChatSync();
  live.applyInitial([m(980), m(981)], true);
  day.applyDay(Array.from({ length: 50 }, (_, i) => m(100 + i)), true);
  // 今天的消息写入实时存储（模拟发送成功），历史 daySync 完全不变
  live.applySent(m(999, 1));
  assert.equal(day.msgs.length, 50);
  const cursor = day.msgs[day.msgs.length - 1].id;
  assert.equal(cursor, 149, "历史分页游标仍指向昨天第50条id=149，而不是今天的999");
  // 历史分页补齐后41条，仍在同一天内
  day.applyMore(Array.from({ length: 41 }, (_, i) => m(150 + i)));
  assert.equal(day.msgs.length, 91);
  assert.equal(day.msgs.at(-1).id, 190);
  assert.ok(day.msgs.every((x) => x.created < 1000 + 500 || x.id <= 190));
  // 实时列表切回最新时重置后保持游标单调
  live.reset();
  live.applyInitial([m(995), m(999, 1)], false);
  assert.deepEqual(live.msgs.map((x) => x.id), [995, 999]);
});

test("beijingDay: 统一按北京时间 UTC+8 划分日期，覆盖跨日/跨月/跨年/闰年", () => {
  // 2026-12-31 15:59:59 UTC = 北京 23:59:59；16:00:00 UTC = 北京 2027-01-01 00:00:00
  assert.equal(beijingDay(Date.parse("2026-12-31T15:59:59.000Z")), "2026-12-31");
  assert.equal(beijingDay(Date.parse("2026-12-31T16:00:00.000Z")), "2027-01-01");
  // 2027-01-31 15:59:59 UTC = 北京 23:59:59 → 16:00:00 跨到 2 月
  assert.equal(beijingDay(Date.parse("2027-01-31T15:59:59.000Z")), "2027-01-31");
  assert.equal(beijingDay(Date.parse("2027-01-31T16:00:00.000Z")), "2027-02-01");
  // 2028 闰年 2/28 23:59:59 北京 → 2/29；2/29 23:59:59 → 3/1
  assert.equal(beijingDay(Date.parse("2028-02-28T15:59:59.000Z")), "2028-02-28");
  assert.equal(beijingDay(Date.parse("2028-02-28T16:00:00.000Z")), "2028-02-29");
  assert.equal(beijingDay(Date.parse("2028-02-29T16:00:00.000Z")), "2028-03-01");
});

test("mergeImagePage: >90 同秒图片跨页合并与游标推进不重复不遗漏，重页去重", () => {
  const all = Array.from({ length: 205 }, (_, i) => ({ id: 1000 + i, created: 1781000000 }));
  all.sort((a, b) => b.id - a.id); // created 相同按 id DESC
  const serverPage = (cursor) => {
    const rest = cursor ? all.filter((x) => x.created < cursor.created || (x.created === cursor.created && x.id < cursor.id)) : all;
    return { messages: rest.slice(0, 90), has_more: rest.length > 90 };
  };
  let state = { items: [], hasMore: false, cursor: null };
  const p1 = serverPage(null);
  state = mergeImagePage(state, p1.messages, p1.has_more, false);
  assert.equal(state.items.length, 90);
  assert.equal(state.cursor.id, all[89].id);
  const c1 = state.cursor.created, id1 = state.cursor.id;
  const p2 = serverPage(state.cursor);
  // 模拟服务端乱序返回一条已在第一页的重复项，前端去重
  p2.messages.splice(5, 0, all[10]);
  state = mergeImagePage(state, p2.messages, p2.has_more, true);
  assert.equal(state.items.length, 180, "重叠一条仍按唯一id合并为180");
  assert.ok(state.cursor.id < id1 && state.cursor.created <= c1, "游标只能向更早方向单调推进");
  const p3 = serverPage(state.cursor);
  state = mergeImagePage(state, p3.messages, p3.has_more, true);
  assert.equal(state.hasMore, false);
  assert.equal(state.items.length, 205);
  assert.deepEqual(state.items.map((x) => x.id), all.map((x) => x.id));

  // 重新拉取（非 append）替换旧列表，不受旧游标干扰
  const fresh = mergeImagePage(state, [{ id: 5000, created: 1781000100 }], false, false);
  assert.deepEqual(fresh.items.map((x) => x.id), [5000]);
  assert.equal(fresh.cursor.id, 5000);
});
