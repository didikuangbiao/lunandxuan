<script setup lang="ts">
import { computed, ref } from "vue";
import { useHome } from "./store";
import Kitten from "./Kitten.vue";
import type { Decor } from "./life";
const props = defineProps<{ editing: boolean }>();
const emit = defineEmits<{ open: [section: string, spot?: string] }>();
const home = useHome(),
  s = computed(() => home.state!),
  life = computed(() => s.value.life);
const style = (slot: string) =>
  life.value.decorations.find((d) => d.slot === slot)?.style || 0;
const spots = ["沙发", "窗台", "书桌"];
const gifts = computed(() =>
  life.value.keepsakes.filter(
    (k) => k.kind === "gift" && k.uid !== s.value.me && !k.seen,
  ),
);
const voice = computed(() =>
  life.value.keepsakes.some(
    (k) => k.kind === "voice" && k.uid !== s.value.me && !k.seen,
  ),
);
const drag = ref<Decor>();
function move(e: PointerEvent, d: Decor) {
  if (!props.editing) return;
  const el = e.currentTarget as HTMLElement;
  if (e.type === "pointerdown") el.setPointerCapture(e.pointerId);
  if (!el.hasPointerCapture(e.pointerId)) return;
  const r = el.parentElement!.getBoundingClientRect();
  drag.value = {
    ...d,
    x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
  };
  if (e.type === "pointerup") {
    const payload = drag.value;
    drag.value = undefined;
    void home.send("decor", payload, "PUT");
  }
}
</script>
<template>
  <div
    v-for="slot in ['sofa', 'lamp', 'rug']"
    :key="slot"
    class="dye"
    :class="slot"
    :data-style="style(slot)"
  ></div>
  <template v-for="d in life.decorations" :key="d.slot">
    <div
      v-if="['shelf', 'table'].includes(d.slot) && d.style"
      class="rail"
      :class="d.slot"
    >
      <button
        class="trinket"
        :class="{ dragging: editing }"
        :aria-label="d.slot === 'table' ? '桌面摆件' : '窗台摆件'"
        :style="{ left: (drag?.slot === d.slot ? drag.x : d.x) * 100 + '%' }"
        @pointerdown="move($event, d)"
        @pointermove="move($event, d)"
        @pointerup="move($event, d)"
        @pointercancel="drag = undefined"
      >
        <svg viewBox="0 0 50 56">
          <g stroke="#703d24" stroke-width="2" stroke-linejoin="round">
            <path
              v-if="d.style === 1"
              fill="#ffd464"
              d="M25 4L31 19L48 21L35 33L39 50L25 41L10 50L14 33L2 21L19 19Z"
            />
            <g v-else-if="d.style === 2">
              <path
                fill="#ffbd65"
                d="M6 19H38V37Q38 49 22 49T6 37ZM38 24Q57 30 38 40Z"
              />
              <ellipse cx="22" cy="19" rx="16" ry="5" fill="#894938" />
            </g>
            <g v-else>
              <path
                fill="#609467"
                d="M25 30Q-4 21 8 12Q20 9 25 30Q19 4 26 3Q33 4 25 30Q34 8 45 14Q50 25 25 30"
              />
              <path fill="#df865b" d="M8 28H43L37 52H14Z" />
            </g>
          </g>
        </svg>
      </button></div
  ></template>
  <button
    v-if="life.born"
    class="cat"
    :class="{ curious: gifts.length }"
    :style="{
      width:
        (s.now - life.born < 604800
          ? 14
          : s.now - life.born < 2592000
            ? 17
            : 20) + '%',
    }"
    aria-label="看看小猫"
    @click="emit('open', '我们的猫')"
  >
    <Kitten
      :asleep="
        (s.now + 28800) % 86400 < 25200 || (s.now + 28800) % 86400 >= 79200
      "
      :outfit="life.outfit"
    />
  </button>
  <template v-for="(spot, i) in spots" :key="i"
    ><button
      v-if="gifts.some((g) => g.spot === spot)"
      class="gift"
      :class="'at' + i"
      :aria-label="'发现礼物 · ' + spot"
      @click="emit('open', '惊喜礼物', spot)"
    >
      <svg viewBox="0 0 52 52">
        <g fill="#ee8570" stroke="#864128" stroke-width="2">
          <path d="M6 20H46V48H6Z M3 16H49V25H3Z" />
          <path
            fill="#ffdc87"
            d="M22 16H30V48H22Z M26 16Q-2 14 12 4Q20-1 26 16Q36-4 43 6Q48 15 26 16"
          />
        </g>
      </svg></button
  ></template>
  <button class="life-entry" @click="emit('open', '小屋生活')">
    小屋生活{{ voice ? " • 留声" : "" }}
  </button>
</template>
<style scoped>
.life-entry,
.cat,
.gift,
.dye,
.rail {
  position: absolute;
}
.life-entry {
  bottom: 2%;
  left: 50%;
  translate: -50%;
  border-radius: 30px;
  color: #73472c;
  padding: 9px 17px;
  background: #fff0d5f5;
  box-shadow: 0 2px 9px #552b2466;
  white-space: nowrap;
  font-weight: 650;
  font-size: 3.6cqw;
}
.dye {
  pointer-events: none;
  mix-blend-mode: color;
  opacity: 0.76;
  filter: blur(1px);
}
.dye[data-style="1"] {
  background: repeating-linear-gradient(45deg, #c25254 0 6px, #dc7662 6px 9px);
}
.dye[data-style="2"] {
  background: #608c78;
}
.dye[data-style="3"] {
  background:
    radial-gradient(#bdb0ed 1.5px, transparent 2px) 0 0 / 10px 10px,
    #7970b6;
}
/* Trace the upholstery below the paws and around the outer armrest only. */
.sofa {
  inset: 0;
  clip-path: polygon(
    0 52%,
    0 44%,
    4% 41%,
    11% 40%,
    8% 45%,
    6% 51%,
    0 52%,
    16% 55%,
    50% 55%,
    53% 53%,
    55% 47%,
    59% 45%,
    65% 45%,
    69% 47%,
    69% 50%,
    67% 52%,
    67% 57%,
    64% 58%,
    60% 59%,
    60% 56%,
    58% 59%,
    18% 63%,
    19% 58%,
    16% 55%
  );
}
.stage.wide .sofa {
  clip-path: polygon(
    18% 58%,
    49% 58%,
    53% 56%,
    54% 50%,
    58% 48%,
    63% 47%,
    67% 49%,
    66% 52%,
    64% 54%,
    65% 59%,
    60% 60%,
    57% 62%,
    19% 65%
  );
}
.stage[data-weather="rain"] .sofa {
  translate: 0 -1.5%;
}
.lamp {
  left: 53.5%;
  top: 28%;
  width: 21%;
  height: 6.6%;
  clip-path: polygon(29% 4%, 72% 4%, 100% 91%, 45% 100%, 0 88%);
}
.stage.wide .lamp {
  left: 53%;
  top: 28.5%;
  width: 19%;
  height: 7.2%;
}
.rug {
  inset: 59.8% 0 13% 0;
  clip-path: polygon(
    44% 0,
    100% 0,
    100% 39%,
    93% 41%,
    88% 26%,
    69% 16%,
    44% 18%
  );
  border-radius: 50%;
  mask: radial-gradient(ellipse closest-side, transparent 76%, black 85%);
}
.stage.wide .rug {
  inset: 62% 3% 11% 1%;
}
.rail {
  height: 6%;
  pointer-events: none;
  width: 26%;
}
.shelf {
  left: 66%;
  top: 21%;
}
.table {
  left: 13%;
  top: 65%;
}
.trinket {
  position: absolute;
  translate: -50%;
  touch-action: none;
  width: 10cqw;
  pointer-events: none;
}
.rail:has(.dragging) {
  z-index: 3;
}
.dragging {
  pointer-events: auto;
  outline: 2px dashed #fff3b9;
  border-radius: 10px;
}
button.cat svg,
button.gift svg,
.trinket svg {
  width: 100%;
  height: auto;
  filter: drop-shadow(0 3px 2px #50291266);
}
.cat {
  width: 18%;
  left: 70%;
  top: 86%;
  z-index: 1;
}
.gift {
  width: 10%;
}
.gift svg {
  pointer-events: none;
  animation: peek 2s infinite alternate;
}
.at0 {
  left: 12%;
  top: 55%;
}
.at1 {
  left: 81%;
  top: 17%;
}
.at2 {
  left: 41%;
  top: 71%;
  z-index: 1;
}
@keyframes peek {
  to {
    translate: 0 -4px;
  }
}
.curious svg {
  transform-origin: bottom;
  animation: curious 5s infinite;
}
@keyframes curious {
  70%,
  90% {
    transform: rotate(0);
  }
  80% {
    transform: rotate(-8deg);
  }
}
</style>
