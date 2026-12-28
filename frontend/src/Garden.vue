<script setup lang="ts">
import { computed, ref } from "vue";
import { useHome } from "./store";
import { shift } from "./date";
import { ritual } from "./life";
import Sketch from "./Sketch.vue";
defineEmits<{ exit: [] }>();
const home = useHome(),
  s = computed(() => home.state!),
  type = ref(0),
  day = ref(""),
  selected = ref("");
const flowers = ["桃花", "向日葵", "绣球", "白雏菊"],
  colors = ["#f18f99", "#f8c449", "#a293d3", "#fffbee"];
const dates = computed(() =>
  [...new Set(s.value.diaries.map((d) => d.day))].sort().reverse(),
);
const anniversaries = computed(() => {
  const {
    today,
    couple: { start },
  } = s.value;
  if (!start) return [];
  const list: string[] = [];
  for (
    let year = Number(start.slice(0, 4)) + 1;
    year <= Number(today.slice(0, 4));
    year++
  ) {
    const date = shift(start, 12 * (year - Number(start.slice(0, 4))));
    if (date <= today) list.push(date);
  }
  return list.reverse();
});
const slots = computed(() =>
  Math.max(16, Math.ceil((s.value.life.flowers.length + 1) / 4) * 4),
);
const bloomed = (f: any) => f.day || f.water >= 2 || s.value.now - f.at >= 172800;
async function tapFlower(f: any) {
  if (f.day) selected.value = f.day;
  if (f.watered !== s.value.today) await ritual("water", f.id);
}
</script>
<template>
  <Teleport to="body">
    <div class="farm">
      <header>
        <h2><Sketch name="花" /> 爱情花园</h2>
        <button class="exit" @click="$emit('exit')">回到小屋 ✕</button>
      </header>
      <p class="hint">选种子，点空地种下；点花浇水，两天开花（已种 {{ s.life.flowers.length }} 朵{{ s.life.flowers.length >= 16 ? "，花园已扩建" : "" }}）</p>
      <div class="plots">
        <div v-for="i in slots" :key="i" class="plot">
          <template v-if="s.life.flowers[i - 1]">
            <button class="flower" @click="tapFlower(s.life.flowers[i - 1])">
              <svg viewBox="0 0 80 100">
                <path d="M39 95Q35 72 40 40M39 81Q11 81 12 64Q32 64 39 81M39 73Q70 71 68 57Q47 57 39 73" fill="#70a26b" stroke="#52754d" stroke-width="3" />
                <g v-if="bloomed(s.life.flowers[i - 1])">
                  <ellipse v-for="j in 8" :key="j" cx="40" cy="20" rx="10" ry="16" :transform="'rotate(' + j * 45 + ' 40 36)'" :fill="colors[s.life.flowers[i - 1].type]" stroke="#c782555e" />
                  <circle cx="40" cy="36" r="10" fill="#cd803b" />
                </g>
                <ellipse v-else cx="40" cy="40" rx="10" ry="14" :fill="colors[s.life.flowers[i - 1].type]" />
              </svg>
              <small>{{ s.life.flowers[i - 1].day || flowers[s.life.flowers[i - 1].type] }}</small>
              <small class="water">{{ s.life.flowers[i - 1].watered === s.today ? "已浇水💧" : "点我浇水" }}</small>
            </button>
          </template>
          <button v-else class="empty" @click="ritual('plant', type)">＋<small>空地</small></button>
        </div>
      </div>
      <div class="seeds">
        <button v-for="(flower, i) in flowers" :key="i" :class="{ picked: i === type }" @click="type = i">
          <i :style="{ background: colors[i] }"></i>{{ flower }}种子
        </button>
      </div>
      <article v-if="selected" class="memory">
        <h3>{{ selected }}</h3>
        <div v-for="d in s.diaries.filter((d) => d.day === selected)" :key="d.uid">
          <p>{{ s.users[d.uid - 1].name }} · {{ d.body }}</p>
          <img v-if="d.photo" :src="'/api/photos/' + d.photo" />
        </div>
        <button @click="selected = ''">收起回忆</button>
      </article>
    </div>
  </Teleport>
</template>
<style scoped>
.farm {
  position: fixed; inset: 0; z-index: 85; overflow-y: auto;
  background: linear-gradient(#bfe3f2 0 26%, #a8cf8e 26% 100%);
  padding: max(16px, env(safe-area-inset-top)) 16px 30px;
  animation: farm-in 0.5s cubic-bezier(0.22, 0.9, 0.3, 1);
}
@keyframes farm-in { from { opacity: 0; transform: scale(0.94); } }
.farm header { display: flex; justify-content: space-between; align-items: center; }
.farm h2 { margin: 0; color: #4a5d23; }
.exit { border: 0; border-radius: 999px; padding: 9px 15px; font-weight: 800; background: #ffffffb8; backdrop-filter: blur(12px); }
.hint { color: #4a5d23; font-weight: 700; font-size: 13px; }
.plots {
  display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px;
  background: #8a5a3b; border-radius: 22px; padding: 14px;
  box-shadow: inset 0 4px 14px #00000033, 0 14px 30px #4a5d2333;
}
.plot {
  aspect-ratio: 0.82; border-radius: 14px;
  background: repeating-linear-gradient(0deg, #6f4527 0 10px, #7d5130 10px 20px);
  box-shadow: inset 0 3px 8px #00000040;
  display: flex;
}
.plot button { flex: 1; background: none; border: 0; color: #fff6e8; font-weight: 800; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; padding: 4px 2px; }
.plot button:active { transform: scale(0.94); }
.flower svg { width: 74%; max-height: 62%; filter: drop-shadow(0 4px 4px #00000030); animation: sway 3.4s ease-in-out infinite; transform-origin: 50% 95%; }
@keyframes sway { 0%,100% { transform: rotate(-2.5deg); } 50% { transform: rotate(2.5deg); } }
.flower small { font-size: 11px; text-shadow: 0 1px 2px #00000055; }
.flower .water { font-size: 10px; opacity: 0.9; }
.empty { font-size: 26px; opacity: 0.75; }
.empty small { font-size: 11px; }
.seeds { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 16px; }
.seeds button { border: 0; border-radius: 999px; padding: 10px 14px; font-weight: 800; background: #ffffffcc; display: flex; gap: 7px; align-items: center; }
.seeds button.picked { background: #b94f40; color: white; }
.seeds i { width: 14px; height: 14px; border-radius: 50%; border: 1px solid #00000022; }
.memory { background: #fff8ea; border-radius: 18px; padding: 14px; margin-top: 16px; }
.memory img { max-width: 100%; border-radius: 12px; }
</style>
