<script setup lang="ts">
import { computed, ref, watch, onUnmounted } from "vue";
import { useHome } from "./store";
import { useVisit, ritual } from "./life";
import { display } from "./date";
import Stars from "./Stars.vue";
import Bedroom from "./Bedroom.vue";
import Garden from "./Garden.vue";
import HeartJar from "./HeartJar.vue";
import Kitten from "./Kitten.vue";
import Keepsakes from "./Keepsakes.vue";
import iconMiss from "./art/crayon/miss.png";
import iconBedroom from "./art/crayon/bedroom.png";
import iconVoice from "./art/crayon/voice.png";
import iconFingertip from "./art/crayon/fingertip.png";
import iconReview from "./art/crayon/review.png";
import iconHug from "./art/crayon/hug.png";
import iconCat from "./art/crayon/cat.png";
import iconGarden from "./art/crayon/garden.png";
import iconCapsule from "./art/crayon/capsule.png";
import iconHome from "./art/crayon/home.png";
import iconMood from "./art/crayon/mood.png";
const choiceIcon: Record<string, string> = {
  "指尖相遇": iconFingertip, "双人卧室": iconBedroom, "声音便利贴": iconVoice,
  "我们的猫": iconCat, "爱情花园": iconGarden, "惊喜礼物": iconCapsule, "布置小屋": iconHome,
};
const props = defineProps<{ inside: boolean; memory: boolean }>();
const emit = defineEmits<{ edit: [active: boolean]; meet: [] }>();
const home = useHome(),
  s = computed(() => home.state!),
  life = computed(() => s.value.life);
const page = ref(""),
  spot = ref(""),
  action = ref(""),
  decor = ref("sofa");
const { live, point, ping } = useVisit(() =>
  page.value === "指尖相遇" ? "sky" : props.inside ? "room" : "home",
);
const together = computed(() => props.inside && live.value?.room);
watch(together, (v) => {
  if (v) emit("meet");
});
const sections = [
  "双人卧室",
  "声音便利贴",
  "我们的猫",
  "爱情花园",
  "惊喜礼物",
  "布置小屋",
];
const slots: Record<string, string> = {
  sofa: "沙发",
  lamp: "台灯",
  rug: "地毯",
  shelf: "窗台摆件",
  table: "桌面摆件",
};
const styles = computed(() =>
  ["shelf", "table"].includes(decor.value)
    ? ["收起", "星星", "杯子", "绿植"]
    : ["原色", "条纹莓红", "松柏绿", "丁香紫"],
);
async function change(style: number) {
  const slot = decor.value;
  if (await home.send(
    "decor",
    {
      slot,
      style,
      x: life.value.decorations.find((d) => d.slot === slot)?.x ?? 0.5,
    },
    "PUT",
  )) home.toast("布置好啦");
}
const age = computed(() =>
  Math.floor((s.value.now - (life.value.born || s.value.now)) / 86400),
);
const catStage = computed(() =>
  age.value < 7 ? "小奶猫" : age.value < 30 ? "少年猫" : "大猫咪",
);
const night = computed(
  () =>
    Number(display(s.value.now).slice(11, 13)) < 7 ||
    Number(display(s.value.now).slice(11, 13)) >= 22,
);
const count = (uid: number, day = s.value.today) =>
  life.value.wishes.find((w) => w.day === day && w.uid === uid)?.total || 0;
const morning = computed(() =>
  life.value.nights.some((n) => n.uid === s.value.me && n.wake <= s.value.now),
);
let delay = 0;
async function open(title: string, where = "") {
  if (title === "星空邀请") {
    const result = await ping();
    if (!result?.invited) return home.toast("这次星空邀请已结束");
    title = "指尖相遇";
  }
  if (title === "心跳") {
    if (!(await ritual("read"))) return;
    await ping();
    home.toast("接住了这份心跳 ♥");
    return;
  }
  if (title === "指尖相遇" && page.value !== "指尖相遇") point.value = null;
  spot.value = where;
  page.value = title;
}
async function care(a: string, i = 0) {
  if (await ritual(a, i)) {
    action.value = a;
    clearTimeout(delay);
    delay = window.setTimeout(() => (action.value = ""), 1800);
  }
}
watch(page, (v) => emit("edit", v === "布置小屋"));
watch(
  () => props.inside,
  () => (page.value = ""),
);
onUnmounted(() => clearTimeout(delay));
defineExpose({ open });
</script>
<template>
  <Teleport to="#presence" v-if="!inside && !memory">
    <button class="status" aria-label="异地陪伴" @click="open('异地陪伴')">
      <span :class="{ online: live?.online }">●</span>
      {{ s.users[2 - s.me].name }}{{ live?.online ? "在线" : " · 陪伴"
      }}{{ live?.pulse ? " ♥" : live?.invited ? " ✧" : morning ? " ☀" : " ›" }}
    </button>
  </Teleport>
  <div v-if="memory && !inside" class="companions">
    <button @click="open('声音日记')">声音日记</button
    ><button @click="open('偷偷想你')">想念纪念卡</button
    ><button @click="open('爱情花园')">回忆花园</button>
  </div>
  <Stars
    v-if="page === '指尖相遇'"
    v-model="point"
    :peer="live?.peer"
    :joined="live?.sky"
    :burst="live?.burst"
    @exit="page = ''"
    @invite="ping(true)"
  />
  <div
    v-else-if="page"
    class="overlay companion"
    :class="{ editing: page === '布置小屋' }"
    @click.self="page = ''"
  >
    <section class="sheet" role="dialog" :aria-label="page" :key="page">
      <div class="between">
        <h2>{{ page }}</h2>
        <button @click="page = ''">完成</button>
      </div>
      <div v-if="page === '小屋生活' || page === '异地陪伴'" class="choices">
        <template v-if="page === '异地陪伴'">
          <button v-if="live?.pulse" @click="open('心跳')">
            <img :src="iconHug" alt="" /><span>接住 {{ live.pulse }} 次心跳</span>
          </button>
          <button v-if="live?.invited" @click="open('星空邀请')">
            <img :src="iconBedroom" alt="" /><span>去看星星</span>
          </button>
          <button v-if="morning" @click="open('双人卧室')">
            <img :src="iconMood" alt="" /><span>早安回顾</span>
          </button>
          <button @click="open('偷偷想你')">
            <img :src="iconMiss" alt="" /><span>偷偷想你</span>
          </button>
        </template>
        <button
          v-if="page === '异地陪伴'"
          class="picked"
          @click="
            ritual('heart').then((ok) => ok && home.toast('心跳已送出 ♥'))
          "
        >
          <img class="big" :src="iconHug" alt="" /><span>发送心跳</span>
        </button>
        <button
          v-for="p in page === '小屋生活'
            ? sections
            : ['指尖相遇', '双人卧室', '声音便利贴']"
          :key="p"
          @click="open(p)"
        >
          <img :src="choiceIcon[p]" alt="" /><span>{{ p }}</span>
        </button>
      </div>
      <Bedroom v-if="page === '双人卧室'" />
      <Garden v-if="page === '爱情花园'" @exit="page = ''" />
      <Keepsakes
        v-if="['声音日记', '声音便利贴', '惊喜礼物'].includes(page)"
        :mode="page"
        :spot="spot"
      />
      <template v-if="page === '偷偷想你'">
        <HeartJar :count="count(s.me)" />
        <button class="picked" @click="ritual('miss')">
          想你了 · {{ count(s.me) }}
        </button>
        <label
          >每晚揭晓 · 北京时间<input
            type="time"
            min="18:00"
            :value="life.reveal"
            @change="
              ritual('reveal', 0, ($event.target as HTMLInputElement).value)
            "
        /></label>
        <article
          v-for="d in [
            ...new Set([
              ...(life.revealed ? [s.today] : []),
              ...life.wishes.map((w) => w.day).filter((d) => d !== s.today),
            ]),
          ]"
          :key="d"
        >
          <small>{{ d }} · 想念纪念卡</small>
          <h3>小熊 {{ count(1, d) }}　♡　小兔 {{ count(2, d) }}</h3>
        </article>
      </template>
      <template v-if="page === '布置小屋'">
        <select v-model="decor" aria-label="布置位置">
          <option v-for="(name, key) in slots" :key="key" :value="key">
            {{ name }}
          </option>
        </select>
        <button
          v-for="(v, i) in styles"
          :key="v"
          :class="{
            picked:
              (life.decorations.find((d) => d.slot === decor)?.style || 0) ===
              i,
          }"
          @click="change(i)"
        >
          {{ v }}
        </button>
        <p>拖动虚线里的摆件调整位置</p>
      </template>
      <template v-if="page === '我们的猫'">
        <Kitten
          class="kit"
          :style="{ width: (age < 7 ? 116 : age < 30 ? 152 : 192) + 'px' }"
          :asleep="night"
          :outfit="life.outfit"
          :action="action"
        />
        <button v-if="!life.born" @click="care('领养')">接小熊回家</button>
        <template v-else>
          <h3>{{ catStage }} · 来家第 {{ age + 1 }} 天</h3>
          <p>{{ night ? "呼噜呼噜，睡着了…" : "今天也要一起玩呀" }}</p>
          <button
            v-for="a in ['喂食', '抚摸', '陪玩']"
            :key="a"
            @click="care(a)"
          >
            {{ a }}
          </button>
          <button @click="care('换装', (life.outfit + 1) % 4)">换装</button>
          <h3>成长日记</h3>
          <p v-if="age >= 30">第 31 天 · 已经是大猫咪啦</p>
          <p v-if="age >= 7">第 8 天 · 第一次跳上窗台</p>
          <p v-for="c in life.care" :key="c.id">
            {{ display(c.at) }} · {{ s.users[c.uid - 1].name }} · {{ c.action }}
          </p>
        </template></template
      >
    </section>
  </div>
</template>
<style scoped>
.companions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-around;
  margin: 10px 0;
  font-size: 14px;
  color: #985238;
  background: #fff6e9ab;
  border-radius: 22px;
  border: 1px dashed #ca905e66;
}
.companions button {
  padding: 11px 7px;
}
.status {
  padding: 7px 8px;
  font-size: 12px;
  color: #985238;
  border: 1px dashed #ca905e96;
  border-radius: 22px;
  white-space: nowrap;
}
.status span {
  color: #c9b39e;
}
.status .online {
  color: #63996f;
}
.companion {
  z-index: 6;
  text-align: center;
}
.companion .sheet {
  background: #fffaf2 url("./art/paper.png");
  background-size: 116px;
}
.companion :deep(button) {
  padding: 10px 13px;
  background: #fae7d3;
  border-radius: 20px;
  margin: 5px 3px;
  font-size: 14px;
  box-shadow: 0 2px 3px #79301513;
}
.companion :deep(button.picked) {
  background: #ac4936;
  color: white;
}
.companion :deep(p) {
  margin: 10px 0;
  font-size: 14px;
}
.choices {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.choices button {
  min-height: 64px;
  font-size: 16px;
}
.choices button:nth-child(3n) {
  background: #e1ecd6;
}
.choices button:nth-child(3n + 1):not(.picked) {
  background: #f8d9cd;
}
.editing {
  pointer-events: none;
  background: none;
}
.editing .sheet {
  pointer-events: auto;
  max-height: 31dvh;
  padding: 8px 14px 18px;
}
.editing .between {
  margin: 0;
}
.editing select {
  padding: 6px;
}
.kit {
  display: block;
  margin: auto;
}
.jar {
  display: flex;
  align-content: flex-start;
  flex-direction: row-reverse;
  flex-wrap: wrap-reverse;
  gap: 3px;
  width: 132px;
  height: 154px;
  border: 4px solid #e2b184;
  border-radius: 20px 20px 42px 42px;
  background: linear-gradient(110deg, #ffe6d3, white, #ffccbb);
  padding: 10px 5px;
  margin: 14px auto;
  color: #dd634d;
  justify-content: center;
  box-shadow:
    inset 5px 3px 0 white,
    0 4px 6px #cb76442b;
}
.jar span {
  animation: drop 0.36s ease-out;
}
@keyframes drop {
  from {
    transform: translateY(-55px);
    opacity: 0.2;
  }
}
</style>

<style scoped>
.sheet .between h2 { font-size: 20px !important; font-weight: 800; }
.sheet .between button { background: #f3e3cb !important; border: 0 !important; box-shadow: none !important; border-radius: 999px !important; padding: 7px 16px !important; font-size: 13px !important; font-weight: 600 !important; color: #6b4f3a !important; }
.choices { display: grid !important; grid-template-columns: repeat(3, 1fr) !important; gap: 20px 8px !important; padding: 24px 4px 8px !important; background: none !important; border: 0 !important; }
.choices button { display: flex !important; flex-direction: column !important; align-items: center !important; justify-content: flex-end !important; gap: 6px !important; background: none !important; background-image: none !important; border: 0 !important; box-shadow: none !important; padding: 4px 0 !important; color: #6b4f3a !important; font-size: 13px !important; font-weight: 600 !important; min-height: 0 !important; transition: transform 0.15s; }
.choices button:active { transform: scale(0.94); }
.choices button img { width: 52px; height: 52px; object-fit: contain; filter: drop-shadow(0 3px 4px rgba(140,90,40,0.22)); }
.choices button img.big { width: 62px; height: 62px; }
.choices button.picked { color: #b94f40 !important; }
</style>
