<script setup lang="ts">
import { watch, ref } from "vue";
import type { Point } from "./life";
const props = defineProps<{
  peer?: Point | null;
  burst?: number;
  joined?: boolean;
}>();
const point = defineModel<Point | null>();
defineEmits<{ exit: []; invite: [] }>();
const burstAt = ref<Point>(),
  mine = ref<Point[]>([]),
  theirs = ref<Point[]>([]);
function move(e: PointerEvent) {
  const el = e.currentTarget as HTMLElement;
  if (e.type === "pointerdown") el.setPointerCapture(e.pointerId);
  if (!el.hasPointerCapture(e.pointerId)) return;
  const b = el.getBoundingClientRect(),
    clip = (v: number) => Math.max(0, Math.min(1, v));
  point.value = [
    clip((e.clientX - b.left) / b.width),
    clip((e.clientY - b.top) / b.height),
  ];
}
watch(point, (v) => (mine.value = v ? [...mine.value.slice(-8), v] : []));
watch(
  () => props.peer,
  (v) => (theirs.value = v ? [...theirs.value.slice(-8), v] : []),
);
watch(
  () => props.burst,
  (v) => {
    if (v) burstAt.value = point.value || props.peer || [0.5, 0.5];
  },
);
function pos(p: Point) {
  return { left: p[0] * 100 + "%", top: p[1] * 100 + "%" };
}
</script>
<template>
  <section class="stars" role="dialog" aria-label="指尖相遇">
    <header>
      <button @click="$emit('exit')">‹ 返回</button
      ><button @click="$emit('invite')">邀请对方</button>
    </header>
    <h2>指尖相遇</h2>
    <p>
      {{ joined ? "沿着星光，碰一碰彼此的指尖" : "按住夜空，划出一道流星" }}
    </p>
    <div
      class="sky"
      @pointerdown="move"
      @pointermove="move"
      @pointerup="point = null"
      @pointercancel="point = null"
      @lostpointercapture="point = null"
    >
      <i
        v-for="i in 93"
        :key="i"
        :style="{
          left: ((i * 37.83) % 100) + '%',
          top: ((i * i * 31.31) % 100) + '%',
          animationDelay: -i * 0.37 + 's',
        }"
      />
      <template v-for="(trail, n) in [mine, theirs]" :key="n">
        <b
          v-for="(p, j) in trail"
          :key="j"
          :style="{
            ...pos(p),
            color: n ? '#ffadbc' : '#ffe194',
            opacity: (j + 1) / trail.length,
            scale: (j + 1) / trail.length,
          }"
        ></b>
      </template>
      <span v-if="burst && burstAt" :key="burst" :style="pos(burstAt)"
        >♥<em
          v-for="j in 32"
          :key="j"
          :style="{
            '--r': j * 11.25 + 'deg',
            '--d': (j % 2 ? 85 : 125) + 'px',
          }"
      /></span>
    </div>
    <img src="./art/embrace.png" alt="小熊和小兔相依看星星" />
  </section>
</template>
<style scoped>
.stars {
  position: fixed;
  margin: 0;
  inset: 0;
  z-index: 7;
  background:
    linear-gradient(#17284666, #17284633),
    url("./art/stars-watercolor.jpg") center/cover;
  color: #fff1cf;
  text-align: center;
  padding-top: max(18px, env(safe-area-inset-top));
  user-select: none;
  display: flex;
  flex-direction: column;
  align-items: center;
}
header {
  display: flex;
  justify-content: space-between;
  width: min(92%, 500px);
}
button {
  border: 1px solid #fff6;
  padding: 9px 15px;
  border-radius: 25px;
  color: inherit;
}
h2 {
  color: inherit;
  margin: 18px 0 8px;
  letter-spacing: 0.2em;
}
p {
  font-size: 13px;
}
.sky {
  position: relative;
  width: min(100%, 500px);
  flex: 1;
  touch-action: none;
  overflow: hidden;
}
.sky * {
  pointer-events: none;
  position: absolute;
}
i,
b,
em {
  background: currentColor;
  border-radius: 50%;
  width: 3px;
  height: 3px;
  box-shadow: 0 0 9px currentColor;
}
i {
  animation: blink 2s infinite alternate;
}
b {
  width: 18px;
  height: 18px;
  translate: -50% -50%;
  box-shadow: 0 0 18px 5px currentColor;
}
span {
  font-size: 36px;
  color: #ffccba;
  translate: -50% -50%;
}
em {
  top: 50%;
  left: 50%;
  animation: burst 1.45s ease-out both;
  width: 6px;
  height: 6px;
}
img {
  width: min(28vh, 55vw);
  margin-bottom: max(20px, env(safe-area-inset-bottom));
  filter: drop-shadow(0 0 22px #ffe9a575);
}
@keyframes blink {
  from {
    opacity: 0.14;
  }
}
@keyframes burst {
  from {
    transform: rotate(var(--r)) translateX(0);
  }
  to {
    transform: rotate(var(--r)) translateX(var(--d));
    opacity: 0;
  }
}
</style>
