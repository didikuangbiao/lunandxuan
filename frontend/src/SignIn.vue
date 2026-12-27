<script setup lang="ts">
import { ref, onUnmounted } from "vue";
import { api, useHome } from "./store";
import { passkey } from "./passkey";
import Sketch from "./Sketch.vue";
const props = defineProps<{ invite: string }>();
const home = useHome();
const mode = ref(props.invite ? "邀请" : "密码"),
  phone = ref(""),
  password = ref(""),
  secret = ref(props.invite),
  error = ref(""),
  busy = ref(false),
  recovery = ref("");
const ticket = ref<{
  id: string;
  code: string;
  image?: string;
  pin?: string;
}>();
let timer = 0;
const options = ["密码", "扫码", "邀请", "找回"];
const methods = ["恢复码", "伴侣协助", "应急码"];
const method = ref("恢复码");
async function run(fn: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await fn();
  } catch (e: any) {
    error.value =
      e.name === "NotAllowedError"
        ? "已取消验证，可以改用密码"
        : e.message || "暂时无法连接";
  } finally {
    busy.value = false;
  }
}
function cancel() {
  clearTimeout(timer);
  if (ticket.value) {
    const { id, code } = ticket.value;
    void api("account/cancel", "POST", { id, code }).catch(() => {});
    ticket.value = undefined;
  }
}
onUnmounted(cancel);
async function exchange() {
  const t = ticket.value;
  if (!t) return;
  try {
    const status = await api("account/exchange", "POST", {
      id: t.id,
      code: t.code,
    });
    if (t !== ticket.value) return;
    if (status.waiting) timer = window.setTimeout(exchange, 2200);
    else {
      ticket.value = undefined;
      await home.sync();
    }
  } catch {
    if (t === ticket.value) {
      error.value = "二维码已过期或网络中断，请刷新二维码";
      cancel();
    }
  }
}
function switchTo(next: string) {
  cancel();
  mode.value = next;
  error.value = password.value = secret.value = "";
  if (next === "扫码")
    void run(async () => {
      ticket.value = await api("account/qr", "POST");
      void exchange();
    });
}
async function submit() {
  if (mode.value === "邀请") {
    await api("login", "POST", {
      token: secret.value.trim().split("#invite=").pop(),
    });
  } else if (mode.value === "密码") {
    await api("account/login", "POST", {
      phone: phone.value,
      password: password.value,
    });
  } else {
    if (method.value === "伴侣协助" && !ticket.value) {
      ticket.value = await api("account/assist", "POST", {
        phone: phone.value,
      });
      return;
    }
    if (
      !confirm(
        "重设成功后，此账号的旧设备会退出，原通行密钥和恢复码会失效。继续吗？",
      )
    )
      return;
    const data = await api("account/recover", "POST", {
      phone: phone.value,
      new: password.value,
      code: ticket.value?.code || secret.value.trim(),
      id: ticket.value?.id || "",
      label:
        method.value === "伴侣协助"
          ? "assist"
          : method.value === "应急码"
            ? "admin"
            : "code",
    });
    ticket.value = undefined;
    recovery.value = data.recovery;
    password.value = secret.value = "";
    return;
  }
  await home.sync();
}
async function unlock() {
  await passkey(false);
  await home.sync();
}
</script>
<template>
  <section class="entry">
    <template v-if="recovery">
      <b>请单独保管新恢复码</b>
      <p>仅显示这一次，请存入密码管理器。</p>
      <code>{{ recovery }}</code><button class="primary" @click="home.sync()">
        已保存，进入小家
      </button>
    </template>
    <template v-else>
      <div class="modes">
        <button
          v-for="tab in options"
          :key="tab"
          :disabled="busy"
          :aria-pressed="mode === tab"
          @click="switchTo(tab)"
        >
          {{ tab }}{{ tab === "找回" ? "账号" : "登录" }}
        </button>
      </div>
      <fieldset :disabled="busy">
        <template v-if="mode === '扫码'">
          <img
            v-if="ticket?.image"
            class="qr"
            alt="登录二维码"
            :src="'data:image/png;base64,' + ticket.image"
          />
          <p>
            用已登录手机打开「设置 → 账号与安全 → 扫码登录」。二维码 3
            分钟内有效，请勿转发。
          </p>
          <button class="link" @click="switchTo('扫码')">刷新二维码</button>
        </template>
        <form v-else @submit.prevent="run(submit)">
          <input
            v-if="mode === '邀请'"
            v-model="secret"
            type="password"
            autocomplete="off"
            placeholder="粘贴专属邀请链接"
            aria-label="邀请链接"
            required
          />
          <template v-else>
            <input
              v-model.trim="phone"
              type="tel"
              autocomplete="username"
              placeholder="手机号"
              aria-label="手机号"
              :readonly="!!ticket"
              required
            />
            <template v-if="mode === '找回'">
              <select
                v-model="method"
                aria-label="找回方式"
                @change="
                  cancel();
                  secret = '';
                  error = '';
                "
              >
                <option v-for="m in methods" :key="m">{{ m }}</option>
              </select>
              <input
                v-if="method !== '伴侣协助'"
                v-model="secret"
                type="password"
                autocomplete="off"
                :placeholder="method"
                required
              />
              <p v-else-if="ticket">
                请和对方通话，读出核对码
                <b>{{ ticket.pin }}</b>
                。对方在「账号与安全」确认后，请在本页设置新密码。10
                分钟内有效。
              </p>
              <small v-else
                >请确认伴侣已绑定账号。请求发出后，请保持本页打开。</small
              >
            </template>
            <input
              v-if="mode === '密码' || method !== '伴侣协助' || ticket"
              v-model="password"
              type="password"
              :autocomplete="
                mode === '密码' ? 'current-password' : 'new-password'
              "
              :placeholder="
                mode === '密码' ? '登录密码' : '新密码（至少 10 位）'
              "
              maxlength="128"
              required
            />
          </template>
          <button class="primary">
            <Sketch name="信件" />{{
              mode !== "找回"
                ? "打开我们的小家"
                : method === "伴侣协助" && !ticket
                  ? "请求伴侣确认"
                  : "重设密码"
            }}
          </button>
        </form>
        <button v-if="mode === '密码'" class="link" @click="run(unlock)">
          使用通行密钥登录
        </button>
      </fieldset>
      <small v-if="mode === '密码'"
        >首次使用请选邀请登录，进入后在设置里绑定手机号。</small
      >
      <small v-if="mode === '邀请'"
        >仅限两人进入 · 邀请链接使用一次后失效</small
      >
    </template>
    <p v-if="error" role="alert">{{ error }}</p>
  </section>
</template>
<style scoped>
.entry,
.entry form,
.entry fieldset {
  display: grid;
  gap: 12px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.modes {
  display: flex;
  justify-content: space-between;
  padding: 4px;
  border-radius: 17px;
  background: #f6e9d9;
}
.modes button {
  flex: 1;
  font-size: clamp(12px, 3.5vw, 15px);
  padding: 10px 0;
  border-radius: 14px;
}
.modes [aria-pressed="true"] {
  background: #fffdf7;
  color: #a34429;
  box-shadow: 0 2px 6px #ac694629;
}
.entry select {
  background: #fffaf0;
  color: inherit;
  border: 1px solid #d9b896;
  border-radius: 12px;
  padding: 12px;
  font: inherit;
}
.entry code {
  overflow-wrap: anywhere;
  user-select: all;
}
.entry .qr {
  width: 200px;
  max-width: 100%;
  margin: auto;
}
.entry [role="alert"] {
  color: #a03125;
}
</style>
