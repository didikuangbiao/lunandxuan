<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from "vue";
import { type Drawing, useHome } from "./store";
import { dayOf } from "./date";
type Line = { width: number; color: string; points: [number, number][] };
const props = defineProps<{ work: Drawing }>();
const home = useHome(),
  w = props.work;
const mine = w.turn === home.state!.me,
  done = w.status === "done",
  editable = mine && w.status === "open";
const who = (uid: number) => home.state!.users.find((u) => u.id === uid)!.name;
const retry = ref(0);
const url = "/api/drawings/" + w.id;
const img = ref<HTMLImageElement>(),
  canvas = ref<HTMLCanvasElement>();
const ready = ref(!w.rounds),
  fail = ref(false);
const palette = [
  "#56372d",
  "#e06851",
  "#ffba52",
  "#589579",
  "#4988ba",
  "#9565aa",
  "#fff9eb",
];
const color = ref(palette[0]),
  size = ref(12);
const lines = ref<Line[]>([]),
  redo = ref<Line[]>([]);
const draft =
  "studio:" + home.state!.me + ":" + w.id + ":" + w.created + ":" + w.rounds;
const fav = computed(() => home.state!.favorites.includes("a" + w.id));
let pointer: number | undefined, ctx: CanvasRenderingContext2D;
function save() {
  if (!editable) return;
  try {
    if (lines.value.length)
      sessionStorage.setItem(draft, JSON.stringify(lines.value));
    else sessionStorage.removeItem(draft);
  } catch {
    home.toast("草稿暂时无法保存，请勿刷新");
  }
}
function paint(line: Line, start = 0) {
  ctx.strokeStyle = line.color;
  ctx.lineWidth = line.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  const [x, y] = line.points[start];
  ctx.moveTo(x, y);
  ctx.lineTo(x + 0.01, y);
  for (let i = start + 1; i < line.points.length; i++)
    ctx.lineTo(...line.points[i]);
  ctx.stroke();
}
function redraw() {
  ctx.clearRect(0, 0, 900, 900);
  for (const l of lines.value) paint(l);
  save();
}
function historyMove(from: Line[], to: Line[]) {
  if (pointer !== undefined) return;
  const last = from.pop();
  if (last) to.push(last);
  redraw();
}
function point(e: PointerEvent): [number, number] {
  const c = canvas.value!,
    r = c.getBoundingClientRect();
  return [
    Math.max(
      0,
      Math.min(899, Math.floor(((e.clientX - r.left) * 900) / r.width)),
    ),
    Math.max(
      0,
      Math.min(
        c.height - 1,
        Math.floor(((e.clientY - r.top) * c.height) / r.height),
      ),
    ),
  ];
}
function start(e: PointerEvent) {
  if (!ready.value || home.busy || pointer !== undefined || e.button !== 0)
    return;
  if (lines.value.length >= 500)
    return home.toast("这一回合笔画已满，请先交棒");
  pointer = e.pointerId;
  canvas.value!.setPointerCapture(pointer);
  const l = { width: size.value, color: color.value, points: [point(e)] };
  lines.value.push(l);
  redo.value = [];
  paint(l);
}
function move(e: PointerEvent) {
  if (pointer !== e.pointerId) return;
  const l = lines.value[lines.value.length - 1];
  const p = point(e),
    q = l.points[l.points.length - 1];
  if (l.points.length >= 4000 || Math.hypot(q[0] - p[0], q[1] - p[1]) < 2)
    return;
  l.points.push(p);
  paint(l, l.points.length - 2);
}
function stop(e: PointerEvent) {
  if (pointer === e.pointerId) {
    pointer = undefined;
    save();
  }
}
async function submit(action: string) {
  if (pointer !== undefined) return;
  if (lines.value.reduce((n, l) => n + l.points.length, 0) > 24000)
    return home.toast("笔画太多，请撤销几笔再试");
  if (
    await home.send(
      "drawings/" + w.id,
      { action, rounds: w.rounds, lines: lines.value },
      "PUT",
    )
  ) {
    try {
      sessionStorage.removeItem(draft);
    } catch {}
    home.toast(
      action === "continue"
        ? "可以继续画啦"
        : action === "accept" || (w.blind && w.rounds === 2)
          ? "已收入双人美术馆"
          : action === "finish"
            ? "等对方确认完成"
            : "已交给对方",
    );
  } else await home.sync();
}
const step = ref(w.rounds),
  playing = ref(false);
let timer = 0;
function replay() {
  clearTimeout(timer);
  playing.value = true;
  step.value = 1;
}
function loaded() {
  fail.value = false;
  ready.value = true;
  if (playing.value)
    timer = window.setTimeout(() => {
      if (step.value < w.rounds) step.value++;
      else playing.value = false;
    }, 850);
}
const output = ref("");
function download() {
  if (!img.value || playing.value || !img.value.naturalWidth) return;
  const c = document.createElement("canvas");
  c.width = 1440;
  c.height = 1700;
  const g = c.getContext("2d")!;
  g.fillStyle = "#f8edda";
  g.fillRect(0, 0, 1440, 1700);
  g.drawImage(img.value, 60, 60, 1320, 1320);
  g.fillStyle = "#69402f";
  g.textAlign = "center";
  g.font = "bold 62px system-ui";
  g.fillText(w.title, 720, 1490, 1280);
  g.font = "38px system-ui";
  g.fillText(
    home.state!.users.map((u) => u.name).join(" × ") +
      "  ·  " +
      dayOf(w.finished!) +
      "  ·  " +
      w.rounds +
      " 次接力",
    720,
    1590,
  );
  output.value = c.toDataURL();
}
onMounted(() => {
  if (!editable) return;
  ctx = canvas.value!.getContext("2d")!;
  try {
    lines.value = JSON.parse(sessionStorage.getItem(draft) || "[]");
    redraw();
  } catch {
    lines.value = [];
  }
});
onBeforeUnmount(() => {
  clearTimeout(timer);
  save();
});
</script>
<template>
  <h3>{{ w.title }}</h3>
  <small v-if="!done"
    >当前是{{ who(home.state!.me) }} ·
    {{ w.blind ? "盲盒接力" : "普通接力" }}</small
  >
  <p v-if="done">
    {{ dayOf(w.finished!) }} ·
    {{ home.state!.users.map((u) => u.name).join(" × ") }} · {{ step }} /
    {{ w.rounds }} 回合
  </p>
  <p v-else-if="!mine">
    已保存，等{{ who(w.turn)
    }}{{
      w.status === "confirm" ? "确认完成" : "接棒"
    }}。对方交棒后，这里会自动打开画布。
  </p>
  <p v-else-if="w.status === 'confirm'">对方想把这幅画收入美术馆</p>
  <p v-else-if="w.blind">
    第 {{ w.rounds + 1 }} / 3 段 ·
    {{ w.rounds === 2 ? "最后一段，画完揭晓" : "记得把线画到纸张下边缘" }}
  </p>
  <p v-else>第 {{ w.rounds + 1 }} 回合 · 轮到你啦</p>
  <div class="paper" :class="{ reveal: done }">
    <img
      v-if="w.rounds && (!w.blind || done || mine)"
      :key="step + ':' + retry"
      ref="img"
      :src="
        url +
        '/picture?round=' +
        w.rounds +
        '&retry=' +
        retry +
        (done ? '&step=' + step : '')
      "
      @load="loaded"
      @error="fail = true"
      :alt="w.blind && !done ? '上一段接缝' : '画作'"
    />
    <canvas
      v-if="editable"
      ref="canvas"
      width="900"
      :height="w.blind ? 300 : 900"
      :class="{ over: !w.blind && w.rounds }"
      @pointerdown="start"
      @pointermove="move"
      @lostpointercapture="stop"
      @pointerup="stop"
      @pointercancel="stop"
    />
  </div>
  <button
    v-if="fail"
    @click="
      fail = false;
      retry++;
    "
  >
    画作加载失败，点此重试
  </button>
  <p v-else-if="editable && !ready">正在载入上一棒…</p>
  <template v-if="editable">
    <div class="tools">
      <button
        v-for="(c, i) in palette"
        :key="c"
        :aria-label="
          ['棕色', '红色', '黄色', '绿色', '蓝色', '紫色', '橡皮'][i]
        "
        :class="{ chosen: color === c }"
        :style="{ background: c }"
        @click="color = c"
      >
        {{ i === 6 ? "擦" : "" }}
      </button>
    </div>
    <div class="tools">
      <input
        aria-label="笔触粗细"
        type="range"
        min="3"
        max="48"
        v-model.number="size"
      /><button :disabled="!lines.length" @click="historyMove(lines, redo)">
        撤销</button
      ><button :disabled="!redo.length" @click="historyMove(redo, lines)">
        重做
      </button>
    </div>
    <button
      class="hot"
      :disabled="!ready || !lines.length"
      @click="submit('pass')"
    >
      {{ w.blind && w.rounds === 2 ? "揭晓盲盒" : "交给对方" }}
    </button>
    <button
      v-if="!w.blind && w.rounds"
      :disabled="!ready || (!lines.length && w.rounds < 2)"
      @click="submit('finish')"
    >
      提议完成
    </button>
    <small>草稿暂存在此标签页，交棒后锁定本回合。</small>
  </template>
  <template v-if="mine && w.status === 'confirm'"
    ><button class="hot" @click="submit('accept')">确认完成</button
    ><button @click="submit('continue')">继续接力</button></template
  >
  <template v-if="done"
    ><button :disabled="playing" @click="replay">
      {{ playing ? "回放中…" : "逐回合回放" }}</button
    ><button
      @click="
        home.send('favorites/a' + w.id + '?active=' + !fav, undefined, 'PUT')
      "
    >
      {{ fav ? "已收藏" : "收藏作品" }}</button
    ><button :disabled="playing || !ready" @click="download">导出高清图</button>
    <div v-if="output">
      <img class="print" :src="output" alt="保存画作" /><a
        :href="output"
        download="我们的画.png"
        >下载画作 · 也可长按保存</a
      >
    </div></template
  >
</template>
<style scoped>
.paper {
  position: relative;
  width: min(100%, 44dvh);
  margin: 10px auto;
  background: #fff9eb;
  box-shadow: 0 2px 8px #7333;
}
.paper img,
.paper canvas,
.print {
  display: block;
  width: 100%;
  height: auto;
  border-radius: 0;
  max-height: none;
}
.paper img {
  pointer-events: none;
  user-select: none;
}
canvas {
  touch-action: none;
  cursor: crosshair;
}
.over {
  position: absolute;
  inset: 0;
}
.tools {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 4px;
  margin: 12px 0;
}
.tools button[aria-label] {
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid #d6b593;
  border-radius: 50%;
  margin: 0;
}
.tools input {
  width: 38%;
  accent-color: #b85c42;
}
.tools .chosen {
  outline: 2px solid #573428;
  outline-offset: 1px;
}
small {
  display: block;
  margin-top: 10px;
}
@media (prefers-reduced-motion: no-preference) {
  .reveal {
    animation: openArt 0.7s both;
  }
  @keyframes openArt {
    from {
      clip-path: inset(0 0 100%);
    }
    to {
      clip-path: inset(0);
    }
  }
}
</style>
