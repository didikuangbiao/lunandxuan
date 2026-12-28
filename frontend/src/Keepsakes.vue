<script setup lang="ts">
import { computed, ref } from "vue";
import { fixDuration, useHome } from "./store";
import { display, dayOf } from "./date";
import Recorder from "./Recorder.vue";
import WavePlayer from "./WavePlayer.vue";
import type { Keepsake } from "./life";
const props = defineProps<{ mode: string; spot?: string }>();
const home = useHome(),
  s = computed(() => home.state!),
  gift = computed(() => props.mode === "惊喜礼物"),
  archive = computed(() => props.mode === "声音日记");
const spot = ref(props.spot || "沙发"),
  body = ref(""),
  due = ref(""),
  file = ref<File>(),
  format = ref("文字"),
  drawing = ref(0),
  favOnly = ref(false),
  date = ref(""),
  reset = ref(0);
const works = computed(() =>
  s.value.room.drawings.filter((d) => d.status === "done"),
);
const fav = (k: Keepsake) => s.value.favorites.includes("v" + k.id);
const items = computed(() =>
  s.value.life.keepsakes.filter((k) =>
    gift.value
      ? k.kind === "gift" && k.spot === spot.value
      : k.kind === "voice" &&
        (!archive.value
          ? !k.seen
          : (!favOnly.value || fav(k)) &&
            (!date.value || dayOf(k.at) === date.value)),
  ),
);
async function send() {
  const data = new FormData();
  data.set("kind", gift.value ? "gift" : "voice");
  data.set("body", body.value);
  data.set("spot", spot.value);
  if (due.value) {
    const time = Date.parse(due.value + "+08:00") / 1000;
    if (!Number.isFinite(time) || time <= s.value.now)
      return home.toast("请指定未来的北京时间");
    data.set("due", String(time));
  }
  if (format.value === "手绘") {
    try {
      const res = await fetch("/api/drawings/" + drawing.value + "/picture");
      if (!res.ok) throw Error();
      data.set("file", await res.blob(), "drawing.png");
    } catch {
      return home.toast("请选择已完成的画作");
    }
  } else if (file.value) data.set("file", file.value);
  if (await home.send("keepsakes", data)) {
    home.toast(gift.value ? "礼物藏好啦" : "声音已贴在小屋");
    reset.value++;
    file.value = undefined;
    body.value = "";
    due.value = "";
    format.value = "文字";
  }
}
async function remove(k: Keepsake) {
  if (confirm("确定删除吗？双方都将无法再查看，收藏也会移除。"))
    if (await home.send("keepsakes/" + k.id, undefined, "DELETE"))
      home.toast("已删除");
}
const transcribing = ref(0);
async function transcribe(k: Keepsake) {
  transcribing.value = k.id;
  try {
    const ok = await home.send("keepsakes/" + k.id + "/transcribe");
    if (ok) home.toast("转好啦");
  } finally {
    transcribing.value = 0;
  }
}
function open(k: Keepsake) {
  if (!k.seen && k.uid !== s.value.me)
    home.send("keepsakes/" + k.id, undefined, "PUT");
}
</script>
<template>
  <div v-if="gift">
    <button
      v-for="p in ['沙发', '窗台', '书桌']"
      :key="p"
      :class="{ picked: p === spot }"
      @click="spot = p"
    >
      {{ p }}
    </button>
  </div>
  <div v-if="archive">
    <label>按日期回听<input type="date" v-model="date" /></label>
    <button @click="date = ''">全部日期</button
    ><button :class="{ picked: favOnly }" @click="favOnly = !favOnly">
      只看收藏
    </button>
  </div>
  <section :key="reset">
    <template v-if="gift">
      <h3>藏一份惊喜在{{ spot }}</h3>
      <textarea
        v-model="body"
        placeholder="写给发现礼物的你…"
        maxlength="600"
      />
      <button
        v-for="m in ['文字', '照片', '语音', '手绘']"
        :key="m"
        :class="{ picked: format === m }"
        @click="
          format = m;
          file = undefined;
        "
      >
        {{ m }}
      </button>
      <input
        v-if="format === '照片'"
        type="file"
        accept="image/*"
        @change="file = ($event.target as HTMLInputElement).files?.[0]"
      />
      <select v-if="format === '手绘'" v-model="drawing">
        <option :value="0">选择美术馆里的作品</option>
        <option v-for="d in works" :key="d.id" :value="d.id">
          {{ d.title }}
        </option>
      </select>
      <label
        >出现时间 · 北京时间，留空立即出现<input
          type="datetime-local"
          v-model="due"
      /></label>
    </template>
    <h3 v-if="archive">录一段声音日记</h3>
    <Recorder v-if="!gift || format === '语音'" v-model="file" />
    <button
      class="picked"
      :disabled="
        home.busy ||
        (!gift && !file) ||
        (gift &&
          (format === '手绘'
            ? !drawing
            : format === '文字'
              ? !body.trim()
              : !file))
      "
      @click="send"
    >
      {{ gift ? "藏好礼物" : archive ? "保存声音日记" : "贴在小屋" }}
    </button>
  </section>
  <article v-for="k in items" :key="k.id">
    <small>{{ s.users[k.uid - 1].name }} · {{ display(k.at) }}</small>
    <button
      v-if="gift && !k.seen && k.uid !== s.me"
      class="picked"
      @click="open(k)"
    >
      拆开礼物
    </button>
    <template v-else>
      <p v-if="gift">
        {{
          k.due > s.now
            ? display(k.due) + " 出现"
            : k.seen
              ? "已拆开"
              : "等你发现"
        }}
      </p>
      <p>{{ k.body }}</p>
      <WavePlayer
        v-if="k.mime?.startsWith('audio')"
        :src="'/api/keepsakes/' + k.id"
        @ended="open(k)"
      />
      <template v-if="k.mime?.startsWith('audio')">
        <p v-if="k.transcript" class="transcript">{{ k.transcript }}</p>
        <button
          v-else
          :disabled="transcribing === k.id"
          @click="transcribe(k)"
        >
          {{ transcribing === k.id ? "正在听…" : "转成文字" }}
        </button>
      </template>
      <img v-else-if="k.mime" :src="'/api/keepsakes/' + k.id" alt="礼物" />
      <button
        v-if="!gift"
        @click="
          home.send(
            'favorites/v' + k.id + '?active=' + !fav(k),
            undefined,
            'PUT',
          )
        "
      >
        {{ fav(k) ? "取消收藏" : "收藏声音" }}
      </button>
      <button v-if="k.uid === s.me" @click="remove(k)">删除</button>
    </template>
  </article>
  <div v-if="!items.length && !gift" class="empty-art">
    <img src="./art/empty-book.jpg" alt="" />
  </div>
  <p v-if="!items.length && !gift">
    {{
      archive ? "这里会留下彼此的声音" : "听完的声音会收进「回忆 · 声音日记」"
    }}
  </p>

</template>
<style scoped>
audio,
select {
  width: 100%;
  margin: 8px auto;
}
p {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
article {
  animation: unwrap 0.5s ease-out;
}
@keyframes unwrap {
  from {
    opacity: 0.2;
    transform: translateY(8px);
  }
}
.empty-art img {
  width: 180px;
  border-radius: 20px;
  mix-blend-mode: multiply;
}
</style>
