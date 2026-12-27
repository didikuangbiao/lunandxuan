<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { api } from "./store";
const needsHome =
  (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) &&
  !matchMedia("(display-mode: standalone)").matches &&
  !(navigator as Navigator & { standalone?: boolean }).standalone;
const supported =
  !needsHome &&
  window.isSecureContext &&
  "Notification" in window &&
  "PushManager" in window &&
  "serviceWorker" in navigator;
const busy = ref(true),
  subscriptionOnly = ref(false),
  active = ref(false),
  registered = ref(false),
  canEnable = ref(false),
  publicKey = ref(""),
  message = ref("正在检查手机提醒…");
let registration: ServiceWorkerRegistration | undefined;

function statusText() {
  if (subscriptionOnly.value) return "仅测试本机订阅，不发送通知。";
  return active.value
    ? "已开启。锁屏不显示正文。"
    : "新消息和到期信件会提醒你，锁屏不显示正文。";
}
function appKey() {
  return Uint8Array.from(
    atob(publicKey.value.replace(/-/g, "+").replace(/_/g, "/")),
    (c) => c.charCodeAt(0),
  );
}
function matches(sub: PushSubscription, key: Uint8Array) {
  const previous = new Uint8Array(
    sub.options.applicationServerKey || new ArrayBuffer(0),
  );
  return (
    previous.length === key.length && key.every((v, i) => previous[i] === v)
  );
}
async function fingerprint(endpoint: string) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(endpoint),
  );
  return Array.from(new Uint8Array(hash), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
async function check() {
  busy.value = true;
  canEnable.value = active.value = registered.value = false;
  try {
    const status = await api("push");
    subscriptionOnly.value = !!status.subscriptionOnly;
    publicKey.value = status.publicKey || "";
    registered.value = status.subscribed;
    if (!publicKey.value) {
      message.value = "此环境暂未启用手机推送，站内提醒照常显示。";
      return;
    }
    if (!supported) {
      message.value = needsHome
        ? "请用 Safari 打开，轻点分享 → 添加到主屏幕，再从桌面图标进入设置。"
        : "请使用支持推送的浏览器，通过 HTTPS 打开。";
      return;
    }
    registration = await navigator.serviceWorker.getRegistration();
    if (!registration?.active) {
      message.value = "浏览器尚未准备好，请刷新后重试。";
      return;
    }
    if (Notification.permission === "denied") {
      message.value = "请在系统或浏览器设置里允许通知，再回到这里检查。";
      return;
    }
    const sub = await registration.pushManager.getSubscription();
    active.value = !!(
      registered.value &&
      Notification.permission === "granted" &&
      sub &&
      matches(sub, appKey()) &&
      (await fingerprint(sub.endpoint)) === status.endpointHash
    );
    canEnable.value = true;
    message.value =
      registered.value && !active.value
        ? "当前手机的订阅已失效或不匹配，点一下重新开启。"
        : statusText();
  } catch {
    message.value = "暂时无法检查推送服务，稍后再试。";
  } finally {
    busy.value = false;
  }
}
function refresh() {
  if (!document.hidden && !busy.value) void check();
}
onMounted(() => {
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("online", refresh);
  void check();
});
onUnmounted(() => {
  document.removeEventListener("visibilitychange", refresh);
  window.removeEventListener("online", refresh);
});
async function toggle() {
  busy.value = true;
  try {
    if (registered.value && (active.value || !canEnable.value)) {
      await api("push", "DELETE");
      registered.value = active.value = false;
      message.value = "已关闭，站内提醒保留。";
      const sub = await registration?.pushManager.getSubscription();
      if (sub) await sub.unsubscribe();
      return;
    }
    if (!registration?.active || !publicKey.value) return;
    if ((await Notification.requestPermission()) !== "granted") {
      message.value = "未获得通知权限，仍可在站内查看。";
      return;
    }
    const manager = registration.pushManager;
    const key = appKey();
    const old = await manager.getSubscription();
    if (old && !matches(old, key)) await old.unsubscribe();
    const sub = await manager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key,
    });
    try {
      await api("push", "PUT", sub.toJSON());
    } catch (e) {
      await sub.unsubscribe();
      throw e;
    }
    registered.value = active.value = true;
    message.value = statusText();
  } catch {
    message.value = "设置未完成，请检查通知权限和网络后重试。";
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section class="push-options">
    <div class="between">
      <b>手机提醒</b>
      <button
        type="button"
        role="switch"
        aria-label="手机提醒"
        :aria-checked="active"
        :disabled="busy || (!registered && !canEnable)"
        @click="toggle"
      >
        {{
          active
            ? subscriptionOnly
              ? "已订阅"
              : "已开启"
            : registered
              ? canEnable
                ? "重新开启"
                : "关闭订阅"
              : canEnable
                ? "开启提醒"
                : "未开启"
        }}
      </button>
    </div>
    <small role="status">{{ message }}</small>
    <button v-if="!busy && !active && !canEnable" type="button" @click="check">
      重新检查
    </button>
  </section>
</template>
<style scoped>
.push-options {
  border-block: 1px dashed #cd9a70;
  padding: 7px 0 11px;
}
button {
  border: 1px solid #bd795b;
  border-radius: 18px;
  padding: 6px 13px;
  font-size: 14px;
}
button[aria-checked="true"] {
  background: #ffe1a7;
}
</style>
