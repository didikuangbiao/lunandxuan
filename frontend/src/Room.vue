<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from "vue";
import { api, useHome } from "./store";
import { poster } from "./export";
import { dayOf } from "./date";
import RoomLife from "./RoomLife.vue";
import Board from "./Board.vue";
import autumn from "./art/rooms/autumn.jpg";
import night from "./art/rooms/night.jpg";
import rain from "./art/rooms/rain.jpg";
import snow from "./art/rooms/snow.jpg";
const props = defineProps<{
  initial: number;
  hug: boolean;
  editing: boolean;
}>();
defineEmits<{
  life: [section: string, spot?: string];
  exit: [];
  tap: [id: number];
  mail: [];
  book: [];
}>();
const home = useHome(),
  s = computed(() => home.state!),
  room = computed(() => s.value.room);
const scenes = { autumn, night, rain, snow };
const labels = {
  auto: "自动昼夜",
  autumn: "秋日暖阳",
  night: "星空夜晚",
  rain: "雨天陪伴",
  snow: "冬日初雪",
};
const scene = computed(() => room.value.scene);
const wide = computed(() => ["rain", "snow"].includes(scene.value));
// Interior bounds (% of the original canvas), measured separately for each illustration.
const frames = {
  autumn: [
    [4.2, 17.35, 19.1, 5.95],
    [26.35, 14, 12.6, 5.15],
    [43.2, 12.1, 9.7, 4.35],
    [9, 25.6, 10.1, 4.9],
    [23.1, 21.65, 21.5, 7.1],
  ],
  night: [
    [4.2, 17.45, 19.1, 5.95],
    [26.35, 14, 12.6, 5.15],
    [43.2, 12.1, 9.7, 4.35],
    [9, 25.6, 10.1, 4.9],
    [23.1, 21.65, 21.5, 7.1],
  ],
  rain: [
    [4.05, 16, 19.6, 7.05],
    [26.5, 12.95, 11.7, 5.5],
    [42.9, 11.5, 9.4, 4.6],
    [8.3, 25.3, 10.7, 5.95],
    [22.05, 20.4, 22.6, 7.8],
  ],
  snow: [
    [4.25, 17.1, 19.5, 7.25],
    [26.4, 13.7, 12.2, 6.1],
    [42, 12, 9.7, 5.3],
    [8.45, 26.95, 10.4, 5.8],
    [21.9, 21.45, 21.6, 8.4],
  ],
};
function box(i: number) {
  const [x, y, w, h] = frames[scene.value][i];
  return { left: x + "%", top: y + "%", width: w + "%", height: h + "%" };
}
const page = ref(props.initial ? "作品" : "");
const id = ref(props.initial),
  work = computed(() => room.value.drawings.find((d) => d.id === id.value));
const done = computed(() =>
  room.value.drawings.filter((d) => d.status === "done"),
);
const active = computed(() =>
  room.value.drawings
    .filter((d) => d.status !== "done")
    .sort(
      (a, b) => Number(b.turn === s.value.me) - Number(a.turn === s.value.me),
    ),
);
const name = (uid: number) => s.value.users.find((u) => u.id === uid)!.name;
function openRelay() {
  page.value = "接力画画";
  if (!home.busy) home.sync();
}
const turn = computed(() => active.value.some((d) => d.turn === s.value.me));
const blind = ref(false),
  title = ref("");
const topics = [
  "窗外的第一场雪",
  "小熊的生日派对",
  "我们未来的家",
  "在月球上野餐",
  "一只穿雨靴的猫",
  "会飞的鲸鱼",
  "两个人的早餐",
  "一只奇怪的小怪兽",
  "蘑菇森林奇遇",
];
function draw() {
  const options = topics.filter((t) => t !== title.value);
  title.value = options[Math.floor(Math.random() * options.length)];
}
function open(key: number) {
  id.value = key;
  page.value = "作品";
}
function back() {
  page.value =
    page.value === "作品"
      ? work.value?.status === "done"
        ? "双人美术馆"
        : "接力画画"
      : "";
}
async function create() {
  if (home.busy) return;
  home.busy = true;
  try {
    const key = await api("drawings", "POST", {
      title: title.value.trim(),
      blind: blind.value,
    });
    await home.sync();
    title.value = "";
    open(key);
  } catch {
    home.toast("没能新建画作，请稍后重试");
  } finally {
    home.busy = false;
  }
}
async function weather(mode: string) {
  if (await home.send("room/weather", { mode }, "PUT")) page.value = "";
}
const slot = ref(0),
  version = ref(0),
  chosen = ref<string | null>(null),
  conflict = ref(false);
const photos = computed(() => s.value.diaries.filter((d) => d.photo));
const days = computed(() =>
  [...new Set(s.value.diaries.map((d) => d.day))].sort().reverse(),
);
function source(item: string | null) {
  if (!item) return "";
  if (item.startsWith("art:"))
    return "/api/drawings/" + item.slice(4) + "/picture?thumb=true";
  if (
    item.startsWith("photo:") &&
    photos.value.some((d) => d.photo === item.slice(6))
  )
    return "/api/photos/" + item.slice(6);
  return "";
}
const entries = (item: string | null) =>
  s.value.diaries.filter((d) => item === "day:" + d.day);
function select(i: number, keep = false) {
  slot.value = i;
  const f = room.value.frames[i];
  version.value = f.version;
  if (!keep)
    chosen.value = source(f.item) || entries(f.item).length ? f.item : null;
  conflict.value = false;
  page.value = "共同照片墙";
}
async function hang() {
  if (home.busy) return;
  home.busy = true;
  try {
    await api("room/frames/" + (slot.value + 1), "PUT", {
      item: chosen.value,
      version: version.value,
    });
    await home.sync();
    page.value = "";
  } catch (e: any) {
    if (e.status === 409) {
      await home.sync();
      version.value = room.value.frames[slot.value].version;
      conflict.value = true;
    }
    home.toast(e.message);
  } finally {
    home.busy = false;
  }
}
const big = ref("");
async function view() {
  const item = chosen.value;
  if (item?.startsWith("art:")) return open(Number(item.slice(4)));
  if (source(item)) big.value = source(item);
  else if (entries(item).length)
    try {
      big.value = await poster(
        item!.slice(4),
        "今天的我们",
        entries(item).map((d) => ({
          label: s.value.users[d.uid - 1].name,
          text: d.body,
          photo: d.photo,
        })),
      );
    } catch {
      home.toast("无法打开纪念卡");
    }
}
let timer = 0;
onMounted(() => {
  home.sync();
  timer = window.setInterval(() => {
    if (!document.hidden && !home.busy) home.sync();
  }, 5000);
});
onUnmounted(() => clearInterval(timer));
</script>
<template>
  <div
    :style="{ '--art': 'url(' + scenes[scene] + ')' }"
    class="room"
    role="dialog"
    aria-label="我们的小屋"
  >
    <div class="stage" :data-weather="scene" :class="{ wide }">
      <div :key="scene" class="painting"></div>
      <div
        v-if="scene !== 'autumn'"
        :class="['window', scene]"
        aria-hidden="true"
      >
        <i
          v-for="i in 24"
          :key="i"
          :style="{
            left: ((i * 37) % 100) + '%',
            animationDelay: -i * 0.37 + 's',
            animationDuration:
              (scene === 'rain' ? 1 : 3) + (i % 5) * 0.33 + 's',
          }"
        />
      </div>
      <div class="glow"></div>
      <RoomLife
        v-if="s.life"
        :editing="editing"
        @open="(section, spot) => $emit('life', section, spot)"
      />
      <button
        class="hit exit"
        aria-label="出门"
        @click="$emit('exit')"
      ></button>
      <button class="climate" aria-label="切换天气" @click="page = '小屋天气'">
        {{ labels[scene] }} ﹀
      </button>
      <button
        v-for="(f, i) in room.frames"
        :key="i"
        class="hit frame"
        :aria-label="'相框 ' + (i + 1)"
        :style="box(i)"
        @click="select(i)"
      >
        <img v-if="source(f.item)" :src="source(f.item)" alt="" />
        <span v-else-if="entries(f.item).length" class="mini"
          ><span v-for="d in entries(f.item)" :key="d.uid"
            ><img v-if="d.photo" :src="'/api/photos/' + d.photo" alt="" /><b
              v-else
              >{{ d.body }}</b
            ></span
          ></span
        >
      </button>
      <button
        class="hit left"
        aria-label="小熊"
        @click="$emit('tap', 1)"
      ></button>
      <button
        class="hit right"
        aria-label="小兔"
        @click="$emit('tap', 2)"
      ></button>
      <span v-if="hug" class="heart" aria-hidden="true">
        <svg viewBox="0 0 40 34">
          <path
            d="M21 31C16 27 2 21 2 11C1 3 12 -2 19 8C24 -2 37 1 38 10C39 18 27 28 21 31Z"
            fill="#dc6148"
            stroke="#9d4335"
            stroke-width="1.4"
          />
          <path
            d="M7 11Q8 6 12 7"
            fill="none"
            stroke="#ffdeaf"
            stroke-width="2.5"
            stroke-linecap="round"
          />
        </svg>
      </span>
      <button
        class="hit door"
        aria-label="美术馆"
        @click="page = '双人美术馆'"
      ></button>
      <button
        class="hit mail"
        aria-label="小屋信封"
        @click="$emit('mail')"
      ></button>
      <button
        class="hit books"
        aria-label="打开回忆"
        @click="$emit('book')"
      ></button>
      <button class="hit pad" aria-label="接力画画" @click="openRelay">
        <span v-if="turn">轮到你啦</span>
      </button>
    </div>
    <div v-if="page" class="shade" @click.self="page = ''">
      <section class="studio" role="dialog" :aria-label="page" :key="page">
        <div class="between">
          <h2>{{ page }}</h2>
          <button aria-label="返回小屋" @click="page = ''">关闭</button>
        </div>
        <fieldset :disabled="home.busy">
          <div v-if="page === '小屋天气'">
            <p>两个人一起看同一片天空</p>
            <button
              v-for="(label, key) in labels"
              :key="key"
              :class="{ hot: room.mode === key }"
              @click="weather(key)"
            >
              {{ label }}
            </button>
            <p>
              北京时间 06:00 天亮，18:00 入夜。手动选择会在次日早上 6
              点恢复自动。
            </p>
          </div>
          <div v-if="page === '共同照片墙'">
            <p v-if="conflict">
              相框已更新。你选的内容还在，可换个位置或确认替换。
            </p>
            <button
              v-for="(f, i) in room.frames"
              :key="f.slot"
              :class="{ hot: slot === i }"
              @click="select(i, true)"
            >
              {{ i + 1 }}
            </button>
            <div v-if="conflict">
              现在墙上
              <img
                v-if="source(room.frames[slot].item)"
                class="thumb"
                :src="source(room.frames[slot].item)"
              /><span v-else>{{
                room.frames[slot].item?.slice(4) || "原画"
              }}</span>
            </div>
            <div v-if="chosen">
              <button @click="view">
                <img
                  v-if="source(chosen)"
                  class="thumb"
                  :src="source(chosen)"
                />{{ chosen.startsWith("day:") ? chosen.slice(4) : "" }}
                放大查看
              </button>
            </div>
            <div>
              <button
                class="hot"
                :disabled="!chosen && !room.frames[slot].item"
                @click="hang"
              >
                {{
                  conflict ? "确认替换" : chosen ? "挂到相框" : "确认还原"
                }}</button><button @click="chosen = null">还原原画</button>
            </div>
            <p v-if="!done.length && !days.length">
              先完成一幅画或留下一篇日记，就可以挂到墙上。
            </p>
            <div class="grid">
              <button
                v-for="d in done"
                :key="d.id"
                @click="chosen = 'art:' + d.id"
              >
                <img loading="lazy" :src="source('art:' + d.id)" alt="" />{{
                  d.title
                }}
              </button>
              <button
                v-for="d in photos"
                :key="d.photo!"
                @click="chosen = 'photo:' + d.photo"
              >
                <img
                  loading="lazy"
                  :src="source('photo:' + d.photo)"
                  alt=""
                />{{ d.day }}
              </button>
              <button v-for="d in days" :key="d" @click="chosen = 'day:' + d">
                纪念卡<br />{{ d }}
              </button>
            </div>
          </div>
          <div v-if="page === '接力画画'">
            <p>
              当前是{{ name(s.me)
              }}{{ active.length ? " · 点下方作品继续" : "" }}
            </p>
            <button
              v-for="d in active"
              :key="d.id"
              :class="{ hot: d.turn === s.me }"
              class="ongoing"
              @click="open(d.id)"
            >
              {{ d.title }} · 已画 {{ d.rounds }} 回合<br
                v-if="d.title.length > 9"
              />
              {{
                d.turn === s.me
                  ? d.status === "confirm"
                    ? "等你确认"
                    : "点我接着画"
                  : "等" +
                    name(d.turn) +
                    (d.status === "confirm" ? "确认" : "接棒")
              }}
              ›
            </button>
            <h3>{{ active.length ? "另开一幅新画" : "一起画点什么？" }}</h3>
            <button :class="{ hot: !blind }" @click="blind = false">
              普通接力</button
            ><button :class="{ hot: blind }" @click="blind = true">
              盲盒接力
            </button>
            <p>
              {{
                blind
                  ? "上、中、下三段，接棒时只看到上一段的边缘。"
                  : "轮流在同一张纸上画，双方确认后收入美术馆。"
              }}
            </p>
            <input v-model="title" placeholder="画作名称" maxlength="32" />
            <button @click="draw">随机题目</button
            ><button class="hot" :disabled="!title.trim()" @click="create">
              开始创作
            </button>
          </div>
          <div class="collection" v-if="page === '双人美术馆'">
            <p v-if="!done.length">还没有完成的作品，一起画第一幅吧。</p>
            <p v-if="done.length">一起画过的 {{ done.length }} 幅作品</p>
            <button @click="openRelay">去画画</button>
            <div class="grid">
              <button v-for="d in done" :key="d.id" @click="open(d.id)">
                <img
                  loading="lazy"
                  :src="source('art:' + d.id)"
                  alt=""
                /><strong>{{ d.title }}</strong
                ><small>{{ dayOf(d.finished!) }}</small>
              </button>
            </div>
          </div>
          <div v-if="page === '作品'">
            <button @click="back">‹ 返回列表</button
            ><Board
              v-if="work"
              :key="
                [s.me, work.id, work.rounds, work.status, work.turn].join('-')
              "
              :work="work"
            />
          </div>
        </fieldset>
      </section>
    </div>
    <button
      v-if="big && page"
      class="shade"
      aria-label="收起大图"
      @click="big = ''"
    >
      <img :src="big" alt="放大查看" />
    </button>
  </div>
</template>
<style scoped>
:global(body:has(.room)) {
  overflow: hidden;
}
.room,
.shade {
  position: fixed;
  inset: 0;
  display: grid;
  place-items: center;
  z-index: 4;
  background: #45291f;
  padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom);
}
.room::before {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: var(--art) center/cover;
  filter: blur(18px) brightness(0.73);
}
.stage {
  height: min(
    calc(100dvh - env(safe-area-inset-top) - env(safe-area-inset-bottom)),
    211vw
  );
  aspect-ratio: 864/1821;
  position: relative;
  overflow: hidden;
  container-type: inline-size;
}
.stage.wide {
  aspect-ratio: 940/1672;
  height: min(
    calc(100dvh - env(safe-area-inset-top) - env(safe-area-inset-bottom)),
    177.87vw
  );
}
/* Keep the painted faces intact, including the original closed eyelids. */
.painting {
  position: absolute;
  inset: 0;
  background: var(--art) center/cover no-repeat;
  pointer-events: none;
  animation: arrive 0.65s ease;
}
@keyframes arrive {
  from {
    opacity: 0.35;
  }
}
.window {
  position: absolute;
  top: 9%;
  left: 69%;
  width: 26%;
  height: 16%;
  overflow: hidden;
  clip-path: polygon(0 0, 100% 23%, 99% 100%, 0 82%);
}
.window i {
  position: absolute;
  top: -10%;
  height: 5px;
  width: 5px;
  background: white;
  border-radius: 50%;
  animation: fall infinite linear;
}
.rain i {
  width: 1px;
  height: 15px;
  opacity: 0.62;
}
.night i {
  top: 32%;
  width: 3px;
  height: 3px;
  animation: shine infinite alternate;
}
.night i:nth-child(odd) {
  top: 59%;
}
.night i:nth-child(3n) {
  top: 74%;
}
.glow {
  position: absolute;
  top: 26%;
  left: 47%;
  width: 32%;
  height: 12%;
  background: radial-gradient(#ffea885e, transparent 65%);
  animation: shine 3s alternate infinite;
  pointer-events: none;
}
.hit,
.climate,
.heart {
  position: absolute;
  display: block;
  padding: 0;
  margin: 0;
}
.hit:focus-visible {
  outline: 3px dashed white;
}
.exit {
  top: 1%;
  left: 2%;
  width: 21%;
  height: 7%;
}
.climate,
.pad span {
  background: #fff2d7;
  border: 1px solid #d19358;
  box-shadow: 0 3px 10px #75422944;
  border-radius: 22px;
  padding: 7px 9px;
  font-size: clamp(12px, 3.35cqw, 17px);
  font-weight: bold;
}
.climate {
  top: 3%;
  right: 3%;
}
.left {
  left: 7%;
  top: 35%;
  width: 23%;
  height: 19%;
}
.right {
  left: 30%;
  top: 35%;
  width: 25%;
  height: 19%;
}
.door {
  left: 76%;
  top: 31%;
  width: 23%;
  height: 23%;
}
.pad {
  left: 52%;
  top: 65%;
  width: 43%;
  height: 23%;
}
.pad span {
  position: absolute;
  top: 0;
  left: 14%;
  animation: shine 1s infinite alternate;
}
.mail {
  top: 71%;
  left: 9%;
  width: 21%;
  height: 7%;
}
.books {
  top: 78%;
  left: 0;
  width: 33%;
  height: 14%;
}
.heart {
  left: 36%;
  bottom: 67%;
  width: 6cqw;
  pointer-events: none;
  filter: drop-shadow(0 0 5px #fff2bf);
  animation: float 2s ease-in-out both;
}
.heart svg {
  display: block;
  width: 100%;
}
.frame {
  transform: skewY(-15deg) skewX(2deg);
  overflow: hidden;
  box-shadow: none;
}
.frame img,
.mini {
  display: flex;
  width: 100%;
  height: 100%;
  object-fit: cover;
  background: #fff3d4;
}
.mini span {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 10px;
}
.shade {
  background: #38201885;
  display: flex;
  align-items: end;
  justify-content: center;
  width: 100%;
  height: 100%;
  overflow: auto;
}
.shade > img {
  max-width: 100%;
  margin: auto;
}
.studio {
  width: min(100%, 500px);
  max-height: 94%;
  overflow: auto;
  padding: 18px 16px 28px;
  background: #fff3dc url("./art/paper.png") center/cover;
  border-radius: 27px 27px 0 0;
  overscroll-behavior: contain;
  text-align: center;
}
.studio :deep(button) {
  border-radius: 16px;
  padding: 10px 12px;
  margin: 4px 2px;
  background: #fffbeb;
  box-shadow: 0 2px 6px #8451291a;
  font-weight: 600;
  min-height: 36px;
}
.studio :deep(button.hot) {
  background: #a84532;
  color: white;
}
.studio :deep(h3) {
  margin: 12px auto 4px;
}
.studio :deep(p) {
  font-size: 14px;
  line-height: 1.6;
  margin: 10px auto;
}
.studio .between {
  position: sticky;
  top: -18px;
  background: #fff0d8;
  z-index: 1;
  border-radius: 18px;
  padding: 0 12px;
}
.studio fieldset {
  display: block;
  min-width: 0;
}
.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 15px;
}
.grid button {
  min-width: 0;
  overflow-wrap: anywhere;
}
.grid img {
  width: 100%;
  aspect-ratio: 1;
  object-fit: cover;
  display: block;
  margin-bottom: 6px;
}
.grid small,
.ongoing {
  display: block;
  width: 100%;
}
.thumb {
  width: 58px;
  height: 58px;
  object-fit: cover;
  vertical-align: middle;
}
@keyframes fall {
  to {
    transform: translate(-3cqw, 39cqw);
  }
}
@keyframes shine {
  from {
    opacity: 0.28;
  }
  to {
    opacity: 1;
  }
}
@keyframes float {
  0% {
    opacity: 0;
    transform: translate(-20%, 15%) scale(0.55) rotate(6deg);
  }
  26% {
    opacity: 1;
    transform: translate(0, -22%) scale(1) rotate(10deg);
  }
  56% {
    opacity: 1;
    transform: translate(9%, -40%) scale(0.95) rotate(6deg);
  }
  100% {
    opacity: 0;
    transform: translate(22%, -100%) scale(0.82) rotate(-6deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .stage * {
    animation: none !important;
  }
  .window {
    display: none;
  }
}

.collection .grid {
  gap: 22px 14px;
  padding: 18px 4px;
}
.collection .grid button {
  border: 1px solid #dfbf94;
  border-radius: 5px;
  padding: 7px 7px 14px;
  position: relative;
  box-shadow: 1px 6px 12px #7043262b;
  transform: rotate(-2deg);
}
.collection .grid button:nth-child(even) {
  transform: rotate(2deg);
}
.collection .grid button:before {
  content: "";
  position: absolute;
  top: -9px;
  left: 31%;
  width: 38%;
  height: 18px;
  background: repeating-linear-gradient(
    55deg,
    #edb66d7a 0 4px,
    #ffe1a594 4px 8px
  );
  transform: rotate(-5deg);
}
.collection .grid img {
  border: 4px double #c58c5f;
  margin-bottom: 9px;
}
.collection .grid small {
  margin-top: 4px;
  font-size: 12px;
}
.frame img {
  background: #fff9eb;
}
.frame img[src*="drawings"] {
  object-fit: contain;
}
</style>
