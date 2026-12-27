import { test } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

function fakeWorker() {
  const listeners = {},
    calls = [];
  const client = {
    focus: async () => calls.push("focused"),
    postMessage: (m) => calls.push(m),
  };
  let windows = [client];
  const self = {
    addEventListener: (name, handler) => (listeners[name] = handler),
    clients: {
      matchAll: async () => windows,
      openWindow: async (url) => calls.push(url),
    },
    registration: {
      showNotification: async (title, options) =>
        calls.push({ title, options }),
    },
  };
  vm.runInNewContext(
    readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"),
    { self },
  );
  function trigger(name, event) {
    let done;
    listeners[name]({
      ...event,
      waitUntil: (promise) => {
        done = promise;
      },
    });
    return done;
  }
  return { calls, trigger, close: () => (windows = []) };
}

test("锁屏不显示消息内容，打开的页面收到同步信号", async () => {
  const { calls, trigger } = fakeWorker();
  await trigger("push", {
    data: { json: () => ({ kind: "letter", id: 42, body: "private text" }) },
  });
  assert.equal(calls[0].options.body, "有一封信等你拆开");
  assert.equal(calls[0].options.tag, "day-42");
  assert.equal(calls[1].type, "day-sync");
  assert(!JSON.stringify(calls).includes("private text"));
  await trigger("notificationclick", {
    notification: { close() {}, data: calls[0].options.data },
  });
  assert.equal(calls[2], "focused");
  assert.equal(calls[3].section, "信件");
});
test("关闭页面后点击提醒只打开本站允许的分类", async () => {
  for (const [kind, expected] of [
    ["sky", "星空邀请"],
    ["heart", "心跳"],
    ["voice", "声音便利贴"],
    ["answer", "问答"],
    ["question", "问答"],
    ["hug", "今天"],
    ["hug_seen", "今天"],
    ["diary", "双人日记"],
    ["drawing", "小屋"],
    ["art", "小屋"],
    ["https://example.invalid", "今天"],
  ]) {
    const { calls, trigger, close } = fakeWorker();
    close();
    await trigger("push", { data: { json: () => ({ kind }) } });
    await trigger("notificationclick", {
      notification: { close() {}, data: calls[0].options.data },
    });
    assert.equal(calls[1], "/?notice=" + encodeURIComponent(expected));
  }
});
