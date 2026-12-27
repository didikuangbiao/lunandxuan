<script setup lang="ts">
import { onMounted, ref } from "vue";
import { api, useHome } from "./store";
import { passkey } from "./passkey";
import Scan from "./Scan.vue";
const home = useHome();
type Info = {
  tail: string | null;
  devices: { id: number; label: string; active: number; current: number }[];
  keys: { id: string; label: string }[];
  pending: { id: string; label: string; expires: number }[];
};
const info = ref<Info>(),
  mode = ref(""),
  phone = ref(""),
  pw = ref(""),
  next = ref(""),
  repeat = ref(""),
  code = ref(""),
  label = ref(""),
  id = ref(""),
  error = ref(""),
  saved = ref(""),
  busy = ref(false);
const load = async () => {
  info.value = await api("account");
};
async function run(fn: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await fn();
  } catch (e: any) {
    error.value =
      e.name === "NotAllowedError" ? "已取消验证" : e.message || "请检查网络";
  } finally {
    busy.value = false;
  }
}
onMounted(() => run(load));
function open(action = "", key: string | number = "", name = "") {
  id.value = String(key);
  mode.value = action;
  label.value = name;
  pw.value = next.value = repeat.value = error.value = code.value = "";
}
async function found(key: string) {
  open();
  await run(async () => {
    const data = await api("account/scan", "POST", { id: key });
    open("确认登录", key, data.label);
  });
}
const paths: Record<string, string> = {
  绑定手机号: "bind",
  修改密码: "change",
  重新生成恢复码: "rotate",
  退出设备: "revoke",
  移除通行密钥: "remove-key",
  确认登录: "approve-qr",
  协助找回: "decision",
  拒绝申请: "decision",
};
async function submit() {
  if (
    ["绑定手机号", "修改密码"].includes(mode.value) &&
    next.value !== repeat.value
  )
    throw new Error("两次输入的密码不一致");
  if (mode.value === "添加通行密钥") await passkey(true, pw.value, label.value);
  else {
    const data = await api("account/" + paths[mode.value], "POST", {
      phone: phone.value,
      password: pw.value,
      new: next.value,
      id: id.value,
      code: code.value,
      label: mode.value === "拒绝申请" ? "reject" : "",
    });
    if (data?.recovery) saved.value = data.recovery;
  }
  open();
  phone.value = "";
  home.toast("操作成功");
  await load();
  await home.sync();
}
function time(value: number) {
  return value ? new Date(value * 1000).toLocaleString("zh-CN") : "尚未更新";
}
</script>
<template>
  <div class="security">
    <p v-if="error" role="alert">{{ error }}</p>
    <fieldset :disabled="busy">
      <template v-if="saved">
        <b>请保存你的恢复码</b>
        <p>仅显示一次，请放入密码管理器，勿发送给他人。</p>
        <code>{{ saved }}</code><button class="primary" @click="saved = ''">
          我已妥善保存
        </button>
      </template>
      <template v-else-if="mode">
        <button class="link" @click="open()">‹ 返回</button>
        <b>{{ mode }}</b>
        <Scan v-if="mode === '扫码登录'" @found="found" />
        <form v-else @submit.prevent="run(submit)">
          <p v-if="mode === '绑定手机号'">
            只用于登录，不发送短信。请确认当前是你自己的角色。
          </p>
          <input
            v-if="mode === '绑定手机号'"
            v-model.trim="phone"
            type="tel"
            placeholder="11 位手机号"
            autocomplete="username"
            required
          />
          <p v-if="mode === '确认登录'">
            允许 {{ label }} 登录当前角色？只确认自己眼前的设备。
          </p>
          <p v-if="mode === '退出设备'">
            将退出{{ label }}并停止该设备的推送。
          </p>
          <p v-if="mode === '重新生成恢复码'">原恢复码将立即失效。</p>
          <p v-if="mode === '移除通行密钥'">
            移除「{{ label }}」后，它将无法用于登录。
          </p>
          <template v-if="mode === '协助找回'">
            <p>
              请先与对方通话，确认是本人在
              {{ label }} 发起申请。批准后对方可在该设备重设密码。
            </p>
            <input
              v-model="code"
              placeholder="对方读出的六位核对码"
              inputmode="numeric"
              pattern="[0-9]{6}"
              required
            />
          </template>
          <input
            v-if="mode === '添加通行密钥'"
            v-model="label"
            maxlength="32"
            placeholder="密钥名称（可选）"
          />
          <input
            v-if="!['绑定手机号', '确认登录', '拒绝申请'].includes(mode)"
            type="password"
            v-model="pw"
            placeholder="你的当前密码"
            autocomplete="current-password"
            required
          />
          <template v-if="['绑定手机号', '修改密码'].includes(mode)">
            <input
              v-model="next"
              type="password"
              minlength="10"
              maxlength="128"
              placeholder="设置新密码（至少 10 位）"
              autocomplete="new-password"
              required
            />
            <input
              v-model="repeat"
              type="password"
              placeholder="再次输入新密码"
              autocomplete="new-password"
              required
            />
          </template>
          <button class="primary">
            {{ mode === "协助找回" ? "确认允许对方重设密码" : "确认" }}
          </button>
        </form>
      </template>
      <template v-else-if="info">
        <div class="between">
          <b
            >{{ home.state?.me === 1 ? "小熊" : "小兔" }} ·
            {{ info.tail ? "尾号 " + info.tail : "尚未绑定" }}</b
          >
          <button class="link" @click="run(load)">刷新</button>
        </div>
        <button v-if="!info.tail" class="primary" @click="open('绑定手机号')">
          绑定手机号
        </button>
        <template v-else>
          <div v-for="p in info.pending" :key="p.id" class="note">
            <b>伴侣请求找回账号</b
            ><small>{{ p.label }} · {{ time(p.expires) }} 前有效</small>
            <button @click="open('协助找回', p.id, p.label)">核对申请</button> ·
            <button @click="open('拒绝申请', p.id)">拒绝</button>
          </div>
          <button
            v-for="action in [
              '扫码登录',
              '修改密码',
              '重新生成恢复码',
              '添加通行密钥',
            ]"
            :key="action"
            class="line"
            @click="open(action)"
          >
            {{ action }} <span aria-hidden="true">›</span>
          </button>
          <div v-for="k in info.keys" :key="k.id" class="between">
            {{ k.label
            }}<button class="link" @click="open('移除通行密钥', k.id, k.label)">
              移除
            </button>
          </div>
        </template>
        <b>登录设备</b>
        <div v-for="d in info.devices" :key="d.id" class="line">
          <div>
            {{ d.label }}<small>{{ time(d.active) }}</small>
          </div>
          <small v-if="d.current">当前设备</small
          ><button
            class="link"
            v-else-if="info.tail"
            @click="open('退出设备', d.id, d.label)"
          >
            退出
          </button>
        </div>
        <button
          v-if="info.tail && info.devices.length > 1"
          class="link"
          @click="open('退出设备', 'others', '其他所有设备')"
        >
          退出其他设备
        </button>
      </template>
      <button v-else @click="run(load)">重新检查</button>
    </fieldset>
  </div>
</template>
<style scoped>
.security fieldset,
.security form {
  display: grid;
  gap: 14px;
  margin: 0;
  padding: 0;
  min-width: 0;
  border: 0;
}
.security small {
  display: block;
  margin-top: 5px;
  color: #8e604c;
}
.security code,
.note {
  display: block;
  padding: 14px;
  border-radius: 14px;
  background: #fbedd6;
  overflow-wrap: anywhere;
}
.security code {
  user-select: all;
}
.line {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 9px 4px;
  border-bottom: 1px dashed #dcb898;
  text-align: left;
}
.security [role="alert"] {
  color: #a73322;
}
</style>
