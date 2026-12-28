self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin || !url.pathname.startsWith("/assets/"))
    return;
  event.respondWith(
    caches.open("day-assets").then(async (cache) => {
      const hit = await cache.match(event.request);
      if (hit) return hit;
      const res = await fetch(event.request);
      if (res.ok) await cache.put(event.request, res.clone());
      return res;
    }),
  );
});

// Never render sender text or accept arbitrary links from a push payload.
// 分类：互动 / 日常 / 一起玩 / 回忆 / 账号
const kinds = {
  hug: ["互动", "收到一个抱抱"],
  hug_seen: ["互动", "你的抱抱被收下啦"],
  pat: ["互动", "被摸摸头啦"],
  kiss: ["互动", "收到一个亲亲"],
  heart: ["互动", "收到一份心跳"],
  sky: ["互动", "邀你一起看星星"],
  mood: ["日常", "对方报了心情天气"],
  diary: ["日常", "双人日记更新了"],
  voice: ["日常", "有一张新的声音便利贴"],
  reply: ["日常", "你的消息有回复啦"],
  rps: ["一起玩", "对方出拳啦，去揭晓猜拳"],
  capsule: ["一起玩", "对方埋下了一个时光胶囊"],
  drawing: ["一起玩", "轮到你接着画啦"],
  art: ["一起玩", "你们的画完成啦"],
  letter: ["回忆", "有一封信等你拆开"],
  question: ["回忆", "有新的恋爱问答"],
  answer: ["回忆", "问答有新回答啦"],
  card: ["回忆", "收到一张和好卡"],
  login: ["账号", "有新设备登录提醒"],
  assist: ["账号", "有账号安全提醒"],
  chat: ["日常", "有新的聊天消息"],
};
// Display category and navigation target are separate concerns.
const targets = {
  chat: "聊天", letter: "信件", question: "问答", answer: "问答",
  sky: "星空邀请", heart: "心跳", voice: "声音便利贴",
  diary: "双人日记", drawing: "小屋", art: "小屋",
  capsule: "时光胶囊", rps: "猜拳奶茶",
  login: "账号与安全", assist: "账号与安全",
};
self.addEventListener("push", (event) => {
  let data;
  try {
    data = event.data?.json();
  } catch {
    data = null;
  }
  const [category, body] = kinds[data?.kind] || ["日常", "有新消息，打开看看吧"];
  event.waitUntil(
    (async () => {
      await self.registration.showNotification("同一天 · " + category, {
        body,
        icon: "/192.png",
        tag: Number.isSafeInteger(data?.id) ? "day-" + data.id : undefined,
        data: { section: targets[data?.kind] || "今天" },
      });
      const windows = await self.clients.matchAll({ type: "window" });
      for (const client of windows) client.postMessage({ type: "day-sync" });
    })(),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const section = event.notification.data?.section || "今天";
  event.waitUntil(
    (async () => {
      const [client] = await self.clients.matchAll({ type: "window" });
      if (client) {
        await client.focus();
        client.postMessage({ type: "day-open", section });
      } else
        await self.clients.openWindow(
          "/?notice=" + encodeURIComponent(section),
        );
    })(),
  );
});
