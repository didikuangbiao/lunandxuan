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
const sections = {
  sky: "星空邀请",
  heart: "心跳",
  voice: "声音便利贴",
  login: "账号与安全",
  assist: "账号与安全",
  letter: "信件",
  question: "问答",
  answer: "问答",
  diary: "双人日记",
  drawing: "小屋",
  art: "小屋",
  hug: "今天",
  hug_seen: "今天",
  pat: "今天",
  kiss: "今天",
};
self.addEventListener("push", (event) => {
  let data;
  try {
    data = event.data?.json();
  } catch {
    data = null;
  }
  const section = Object.hasOwn(sections, data?.kind)
    ? sections[data.kind]
    : "今天";
  event.waitUntil(
    (async () => {
      await self.registration.showNotification("同一天", {
        body:
          section === "星空邀请"
            ? "邀你一起看星星"
            : section === "心跳"
              ? "收到一份心跳"
              : section === "声音便利贴"
                ? "小屋里有一张声音便利贴"
                : section === "账号与安全"
                  ? "有新的账号安全提醒"
                  : section === "信件"
                    ? "有一封信等你拆开"
                    : data?.kind === "drawing"
                      ? "轮到你接着画啦"
                      : data?.kind === "art"
                        ? "你们的画完成啦"
                        : data?.kind === "hug_seen"
                          ? "你的抱抱被收下啦"
                          : data?.kind === "hug"
                            ? "收到一个抱抱"
                            : data?.kind === "pat"
                              ? "被摸摸头啦"
                              : data?.kind === "kiss"
                                ? "收到一个亲亲"
                            : "有新消息，打开看看吧",
        icon: "/192.png",
        tag: Number.isSafeInteger(data?.id) ? "day-" + data.id : undefined,
        data: { section },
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
