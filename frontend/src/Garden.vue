<script setup lang="ts">
import { computed, ref } from "vue";
import { useHome } from "./store";
import { shift } from "./date";
import { ritual } from "./life";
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
</script>
<template>
  <div class="garden">
    <button v-for="d in anniversaries" :key="d" @click="selected = d">
      ♡ {{ Number(d.slice(0, 4)) - Number(s.couple.start!.slice(0, 4)) }} 周年 ·
      {{ d }}
    </button>
    <div v-for="f in s.life.flowers" :key="f.id" class="plant">
      <button @click="selected = f.day || ''" :aria-label="flowers[f.type]">
        <svg viewBox="0 0 80 100">
          <path
            d="M39 95Q35 72 40 40M39 81Q11 81 12 64Q32 64 39 81M39 73Q70 71 68 57Q47 57 39 73"
            fill="#70a26b"
            stroke="#52754d"
            stroke-width="3"
          />
          <g v-if="f.day || f.water >= 2 || s.now - f.at >= 172800">
            <ellipse
              v-for="j in 8"
              :key="j"
              cx="40"
              cy="20"
              rx="10"
              ry="16"
              :transform="'rotate(' + j * 45 + ' 40 36)'"
              :fill="colors[f.type]"
              stroke="#c782555e"
            />
            <circle cx="40" cy="36" r="10" fill="#cd803b" />
          </g>
          <ellipse
            v-else
            cx="40"
            cy="40"
            rx="10"
            ry="14"
            :fill="colors[f.type]"
          />
        </svg>
        {{ f.day || flowers[f.type] }}
      </button>
      <button :disabled="f.watered === s.today" @click="ritual('water', f.id)">
        {{ f.watered === s.today ? "已浇水" : "浇水" }}
      </button>
    </div>
    <p v-if="!s.life.flowers.length">种下第一朵花吧</p>
  </div>
  <article v-if="selected">
    <h3>{{ selected }}</h3>
    <div v-for="d in s.diaries.filter((d) => d.day === selected)" :key="d.uid">
      <p>{{ s.users[d.uid - 1].name }} · {{ d.body }}</p>
      <img v-if="d.photo" :src="'/api/photos/' + d.photo" />
    </div>
    <button @click="selected = ''">收起回忆</button>
  </article>
  <button
    v-for="(flower, i) in flowers"
    :key="i"
    :class="{ picked: i === type }"
    @click="type = i"
  >
    {{ flower }}
  </button>
  <select v-model="day">
    <option value="">自由种植 · 两天开花</option>
    <option v-for="d in dates" :key="d" :value="d">回忆开花 · {{ d }}</option>
  </select>
  <button
    class="picked"
    @click="ritual('plant', type, undefined, day || undefined)"
  >
    {{ day ? "种进花园" : "种下花苗" }}
  </button>
</template>
<style scoped>
.garden {
  background: linear-gradient(#cce6eb, #fff6d9 52%, #abc983 53%, #7ba46e);
  min-height: 210px;
  border-radius: 28px;
  padding: 12px;
  display: flex;
  align-items: end;
  justify-content: center;
  flex-wrap: wrap;
}
.plant {
  width: 33%;
  font-size: 12px;
}
.garden .plant button:first-child {
  background: none;
  padding: 0;
  color: #533b29;
  font-weight: bold;
}
.plant button svg {
  display: block;
  width: 72px;
  height: 96px;
  margin: auto;
}
select {
  padding: 10px;
  border-radius: 14px;
  background: white;
  border: 1px solid #f3cdad;
  width: 100%;
}
</style>
