<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { CharacterDef, Pose } from "./characters";

const props = withDefaults(
  defineProps<{ character: CharacterDef; pose?: Pose; flip?: boolean; outfit?: string }>(),
  { pose: "idle", flip: false, outfit: "" },
);
const c = computed(() => props.character.colors);
const eyesClosed = computed(() =>
  ["sleep", "happy", "kiss"].includes(props.pose),
);
const prevPose = ref<Pose | null>(null);
let fadeTimer = 0;
watch(
  () => props.pose,
  (next, prev) => {
    if (prev && next !== prev) {
      prevPose.value = prev;
      clearTimeout(fadeTimer);
      fadeTimer = window.setTimeout(() => (prevPose.value = null), 300);
    }
  },
);
const place = (v?: [number, number, number]) =>
  v ? { width: v[0] + "%", left: v[1] + "%", bottom: v[2] + "%" } : {};
</script>
<template>
  <div
    v-if="character.poses"
    class="rig-sprite"
    :class="[pose, { flip }]"
    role="img"
    :aria-label="character.name"
  >
    <span class="ground"></span>
    <img
      v-if="prevPose"
      class="sprite sprite-prev"
      :src="character.poses[prevPose] || character.poses.idle"
      alt=""
    />
    <img
      :key="pose"
      class="sprite sprite-in"
      :src="character.poses[pose] || character.poses.idle"
      alt=""
    />
    <img v-if="outfit" class="outfit-on" :src="outfit" alt="" />
    <span v-if="pose === 'kiss' || pose === 'hug'" class="fx heart">♡</span>
    <span v-if="pose === 'happy'" class="fx spark">✧</span>
    <span v-if="pose === 'sleep'" class="fx zzz">z Z</span>
  </div>
  <div
    v-else-if="character.parts"
    class="rig-img"
    :class="[pose, { flip }]"
    role="img"
    :aria-label="character.name"
  >
    <span class="ground"></span>
    <span class="actor">
      <img
        class="layer body-layer"
        :src="character.parts.body"
        :style="place(character.parts.layout.body)"
        alt=""
      />
      <span class="head-layer" :style="place(character.parts.layout.head)">
        <img class="layer head-img" :src="character.parts.head" alt="" />
        <img
          v-if="character.parts.ears"
          class="layer ears-layer"
          :src="character.parts.ears"
          :style="place(character.parts.layout.ears)"
          alt=""
        />
      </span>
      <img
        v-if="character.parts.arm"
        class="layer arm-layer"
        :src="character.parts.arm"
        :style="place(character.parts.layout.arm)"
        alt=""
      />
    </span>
    <img v-if="outfit" class="outfit-on" :src="outfit" alt="" />
    <span v-if="pose === 'kiss' || pose === 'hug'" class="fx heart">♡</span>
    <span v-if="pose === 'happy'" class="fx spark">✧</span>
    <span v-if="pose === 'sleep'" class="fx zzz">z Z</span>
  </div>
  <svg
    v-else
    class="rig"
    :class="[pose, { flip }]"
    viewBox="0 0 160 180"
    role="img"
    :aria-label="character.name"
    :style="{
      '--body': c.body,
      '--stroke': c.stroke,
      '--belly': c.belly,
      '--ear-inner': c.earInner,
      '--accessory': c.accessory,
      '--cheek': c.cheek,
    }"
  >
    <ellipse class="shadow" cx="80" cy="170" rx="42" ry="7" />
    <g class="whole">
      <path
        v-if="character.tail"
        class="tail part"
        d="M112 142q34 4 30-30q22 22-4 42q-14 10-26-2Z"
      />
      <g class="arm arm-l part">
        <path d="M48 112q-24 8-22 30q10 8 24-8q8-10 4-22Z" />
      </g>
      <g class="arm arm-r part">
        <path d="M112 112q24 8 22 30q-10 8-24-8q-8-10-4-22Z" />
      </g>
      <path
        class="body part"
        d="M42 168q-4-52 38-54q42 2 38 54q-38 8-76 0Z"
      />
      <ellipse class="belly" cx="80" cy="146" rx="23" ry="20" />
      <g class="head">
        <g v-if="character.ears === 'round'" class="ears part">
          <circle cx="42" cy="42" r="17" />
          <circle cx="118" cy="42" r="17" />
          <circle class="inner" cx="42" cy="42" r="8" />
          <circle class="inner" cx="118" cy="42" r="8" />
        </g>
        <g v-else-if="character.ears === 'long'" class="ears part">
          <path d="M56 48C28 8 44-14 66 38Z" />
          <path d="M104 38c22-52 38-30 10 10Z" />
          <path class="inner" d="M57 38C42 12 50 2 61 32Z" />
          <path class="inner" d="M99 32c11-30 19-20 4 6Z" />
        </g>
        <g v-else-if="character.ears === 'pointy'" class="ears part">
          <path d="M40 52 34 16l34 22Z" />
          <path d="M120 52l6-36-34 22Z" />
          <path class="inner" d="M43 44l-3-18 17 12Z" />
          <path class="inner" d="M117 44l3-18-17 12Z" />
        </g>
        <ellipse class="face part" cx="80" cy="76" rx="52" ry="44" />
        <ellipse class="muzzle" cx="80" cy="94" rx="19" ry="15" />
        <ellipse class="cheek" cx="44" cy="90" rx="10" ry="6" />
        <ellipse class="cheek" cx="116" cy="90" rx="10" ry="6" />
        <g v-if="eyesClosed" class="eyes-closed">
          <path d="M48 74q7 8 14 0M98 74q7 8 14 0" />
        </g>
        <g v-else class="eyes">
          <circle cx="55" cy="74" r="4" />
          <circle cx="105" cy="74" r="4" />
          <circle class="spark" cx="56.5" cy="72.5" r="1.3" />
          <circle class="spark" cx="106.5" cy="72.5" r="1.3" />
        </g>
        <path
          v-if="character.beak"
          class="beak"
          d="M68 88h24l-12 12Z"
        />
        <template v-else>
          <path class="nose" d="M75 86h10l-5 5Z" />
          <path
            v-if="pose === 'kiss'"
            class="mouth"
            d="M80 96q-6-4-8 1q4 5 8 1q4 4 8-1q-2-5-8-1Z"
          />
          <path
            v-else-if="pose === 'sad'"
            class="mouth"
            d="M71 104q9-7 18 0"
          />
          <ellipse
            v-else-if="pose === 'happy'"
            class="mouth-open"
            cx="80"
            cy="100"
            rx="7"
            ry="8"
          />
          <path v-else class="mouth" d="M80 91v5m-9 1q4 6 9-1q5 7 9 1" />
        </template>
        <g v-if="character.accessory === 'bow'" class="bow">
          <path d="M104 34 82 20q-4 18 12 20Z" />
          <path d="M104 34l24-12q2 18-14 18Z" />
          <circle cx="104" cy="34" r="7" />
        </g>
      </g>
      <g v-if="character.accessory === 'scarf'" class="scarf">
        <path d="M46 112q34 14 68 0l-4 16q-30 10-60 0Z" />
        <path d="M98 124l16 30-14 4-10-28Z" />
      </g>
      <g v-else-if="character.accessory === 'bell'" class="bell">
        <path d="M52 110q28 12 56 0l-3 10q-25 9-50 0Z" />
        <circle cx="80" cy="126" r="8" />
        <path d="M74 128h12" />
      </g>
    </g>
  </svg>
</template>
<style scoped>
.rig {
  width: 100%;
  height: auto;
  display: block;
  overflow: visible;
}
.flip .whole {
  transform: scaleX(-1);
  transform-origin: 80px 90px;
}
.part {
  fill: var(--body);
  stroke: var(--stroke);
  stroke-width: 2.5;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.inner {
  fill: var(--ear-inner);
  stroke: none;
}
.belly,
.muzzle {
  fill: var(--belly);
}
.shadow {
  fill: #7c4a2d;
  opacity: 0.16;
}
.cheek {
  fill: var(--cheek);
  opacity: 0.65;
}
.eyes circle,
.nose,
.mouth-open {
  fill: #603625;
}
.eyes .spark {
  fill: #fff;
}
.eyes-closed path,
.mouth {
  fill: none;
  stroke: #603625;
  stroke-width: 3;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.beak {
  fill: #f2a541;
  stroke: #b96f1e;
  stroke-width: 2;
  stroke-linejoin: round;
}
.bow path,
.bow circle,
.scarf path,
.bell path {
  fill: var(--accessory);
  stroke: #00000022;
  stroke-width: 2;
  stroke-linejoin: round;
}
.bell circle {
  fill: #f6c453;
  stroke: #b9821e;
  stroke-width: 2;
}
.whole {
  transform-origin: 80px 168px;
  animation: breathe 3.8s ease-in-out infinite alternate;
}
.head {
  transform-origin: 80px 112px;
  animation: nod 5.5s ease-in-out infinite;
}
.ears {
  transform-origin: 80px 48px;
  animation: ear-wiggle 4.6s ease-in-out infinite;
}
.arm-l {
  transform-origin: 50px 114px;
  animation: sway-l 3.8s ease-in-out infinite alternate;
}
.arm-r {
  transform-origin: 110px 114px;
  animation: sway-r 3.8s ease-in-out infinite alternate;
}
.tail {
  transform-origin: 112px 146px;
  animation: tail-wag 2.8s ease-in-out infinite alternate;
}
.eyes {
  transform-origin: 80px 74px;
  animation: blink 4.8s infinite;
}
/* 动作预设：新动作只需在这里加一组骨骼姿态 */
.wave .arm-r {
  animation: wave 0.9s ease-in-out infinite alternate;
}
.wave .head {
  animation: nod 1.8s ease-in-out infinite;
}
.happy .whole {
  animation: bounce 0.72s ease-in-out infinite alternate;
}
.happy .arm-l {
  animation: arms-up-l 0.72s ease-in-out infinite alternate;
}
.happy .arm-r {
  animation: arms-up-r 0.72s ease-in-out infinite alternate;
}
.hug .whole {
  animation: lean-in 1.6s ease-in-out infinite alternate;
}
.hug .arm-l {
  transform: rotate(-38deg);
  animation: none;
}
.hug .arm-r {
  transform: rotate(38deg);
  animation: none;
}
.hug .head {
  transform: rotate(4deg) translateY(3px);
  animation: none;
}
.sleep .whole {
  animation: breathe 5.6s ease-in-out infinite alternate;
}
.sleep .head {
  transform: rotate(-5deg) translateY(5px);
  animation: sleep-nod 5.6s ease-in-out infinite alternate;
}
.sleep .ears {
  animation: none;
  transform: rotate(-3deg);
}
.pat .head {
  animation: pat-dip 1.1s ease-in-out infinite;
}
.pat .arm-r {
  animation: wave 1.1s ease-in-out infinite alternate;
}
.kiss .whole {
  animation: lean-in 1.4s ease-in-out infinite alternate;
}
.kiss .head {
  transform: rotate(6deg) translate(4px, 3px);
  animation: none;
}
.sad .whole {
  animation: breathe 6s ease-in-out infinite alternate;
}
.sad .head {
  transform: rotate(-3deg) translateY(7px);
  animation: none;
}
.sad .ears {
  transform: rotate(7deg) translateY(5px);
  animation: none;
}
.sad .arm-l,
.sad .arm-r {
  animation: none;
  transform: rotate(6deg);
}
@keyframes breathe {
  from { transform: scale(1, 1); }
  to { transform: scale(1.012, 1.028); }
}
@keyframes nod {
  0%, 100% { transform: rotate(-2deg); }
  50% { transform: rotate(2deg) translateY(1px); }
}
@keyframes ear-wiggle {
  0%, 82%, 100% { transform: rotate(0); }
  88% { transform: rotate(-3deg); }
  94% { transform: rotate(2.5deg); }
}
@keyframes sway-l {
  from { transform: rotate(3deg); }
  to { transform: rotate(-5deg); }
}
@keyframes sway-r {
  from { transform: rotate(-3deg); }
  to { transform: rotate(5deg); }
}
@keyframes tail-wag {
  from { transform: rotate(-4deg); }
  to { transform: rotate(7deg); }
}
@keyframes blink {
  0%, 92%, 100% { transform: scaleY(1); }
  95% { transform: scaleY(0.08); }
}
@keyframes wave {
  from { transform: rotate(118deg); }
  to { transform: rotate(152deg); }
}
@keyframes bounce {
  from { transform: translateY(0) scale(1, 1); }
  to { transform: translateY(-9px) scale(0.99, 1.03); }
}
@keyframes arms-up-l {
  from { transform: rotate(96deg); }
  to { transform: rotate(126deg); }
}
@keyframes arms-up-r {
  from { transform: rotate(-96deg); }
  to { transform: rotate(-126deg); }
}
@keyframes lean-in {
  from { transform: rotate(-1.5deg) translateX(-1px); }
  to { transform: rotate(2.5deg) translateX(3px); }
}
@keyframes sleep-nod {
  from { transform: rotate(-5deg) translateY(5px); }
  to { transform: rotate(-3deg) translateY(8px); }
}
@keyframes pat-dip {
  0%, 100% { transform: rotate(0) translateY(0); }
  45% { transform: rotate(2deg) translateY(6px); }
}

/* 绘本图层皮肤：图层跟着骨骼动，挤压拉伸+影子去纸片感 */
.rig-img {
  position: relative;
  width: 100%;
  aspect-ratio: 1;
}
.rig-img .ground {
  position: absolute;
  left: 18%;
  right: 18%;
  bottom: 1%;
  height: 7%;
  border-radius: 50%;
  background: radial-gradient(ellipse, #7c4a2d38, transparent 70%);
  animation: shadow-breathe 3.8s ease-in-out infinite alternate;
}
.rig-img .actor {
  position: absolute;
  inset: 0;
  transform-origin: 50% 92%;
  animation: img-breathe 3.8s ease-in-out infinite alternate;
}
.rig-img.flip .actor {
  scale: -1 1;
}
.rig-img .layer {
  position: absolute;
  height: auto;
  pointer-events: none;
  user-select: none;
  filter: drop-shadow(0 3px 3px #7c4a2d26);
}
.rig-img .head-layer {
  position: absolute;
  aspect-ratio: 1.05;
  transform-origin: 42% 88%;
  animation: img-nod 5.5s ease-in-out infinite;
}
.rig-img .head-img {
  width: 100%;
  left: 0;
  bottom: 0;
}
.rig-img .ears-layer {
  transform-origin: 12% 46%;
  animation: img-ears 3.4s ease-in-out infinite;
}
.rig-img .arm-layer {
  transform-origin: 16% 72%;
  animation: img-arm 4.2s ease-in-out infinite alternate;
}
.rig-img .fx {
  position: absolute;
  z-index: 3;
  animation: float-up 2.4s ease-in-out infinite;
}
.rig-img .heart { right: 6%; top: 8%; font-size: 26px; color: #f28b82; }
.rig-img .spark { right: 10%; top: 4%; font-size: 20px; color: #e8a13c; }
.rig-img .zzz { right: 4%; top: 2%; font-size: 15px; color: #66658d; font-weight: 700; }
.rig-img.wave .actor { animation: img-rock 0.9s ease-in-out infinite alternate; }
.rig-img.wave .arm-layer { animation: img-wave 0.55s ease-in-out infinite alternate; }
.rig-img.wave .ears-layer { animation: img-ears 1.1s ease-in-out infinite; }
.rig-img.happy .actor { animation: img-bounce 0.66s ease-in-out infinite alternate; }
.rig-img.happy .ground { animation: shadow-bounce 0.66s ease-in-out infinite alternate; }
.rig-img.happy .head-layer { animation: img-nod 1.3s ease-in-out infinite; }
.rig-img.hug .actor { animation: img-lean 1.6s ease-in-out infinite alternate; }
.rig-img.hug .arm-layer { transform: rotate(-16deg); animation: none; }
.rig-img.kiss .actor { animation: img-lean 1.3s ease-in-out infinite alternate; }
.rig-img.kiss .head-layer { transform: rotate(7deg) translate(4%, 3%); animation: none; }
.rig-img.pat .head-layer { animation: img-pat 1.1s ease-in-out infinite; }
.rig-img.sleep .actor { animation: img-breathe 5.8s ease-in-out infinite alternate; }
.rig-img.sleep .head-layer { transform: rotate(6deg) translateY(5%); animation: img-sleep-nod 5.8s ease-in-out infinite alternate; }
.rig-img.sleep .ears-layer { animation: none; transform: rotate(9deg); }
.rig-img.sad .actor { animation: img-breathe 6.5s ease-in-out infinite alternate; filter: saturate(0.72); }
.rig-img.sad .head-layer { transform: rotate(-7deg) translateY(7%); animation: none; }
.rig-img.sad .ears-layer { transform: rotate(16deg); animation: none; }
@keyframes float-up { 50% { transform: translateY(-8px) rotate(6deg); opacity: 0.75; } }
@keyframes img-breathe {
  from { transform: scale(1, 1); }
  to { transform: scale(1.014, 1.03) translateY(-0.6%); }
}
@keyframes shadow-breathe {
  from { transform: scaleX(1); opacity: 0.85; }
  to { transform: scaleX(0.94); opacity: 0.65; }
}
@keyframes img-nod {
  0%, 100% { transform: rotate(-2.4deg); }
  50% { transform: rotate(2deg) translateY(1.2%); }
}
@keyframes img-ears {
  0%, 78%, 100% { transform: rotate(0); }
  86% { transform: rotate(-7deg); }
  93% { transform: rotate(4deg); }
}
@keyframes img-arm {
  from { transform: rotate(5deg); }
  to { transform: rotate(-4deg); }
}
@keyframes img-wave {
  from { transform: rotate(-24deg); }
  to { transform: rotate(10deg); }
}
@keyframes img-rock {
  from { transform: rotate(-2.4deg); }
  to { transform: rotate(2.4deg) translateY(-1.5%); }
}
@keyframes img-bounce {
  from { transform: translateY(0) scale(1.03, 0.96); }
  to { transform: translateY(-7%) scale(0.98, 1.04); }
}
@keyframes shadow-bounce {
  from { transform: scaleX(1); opacity: 0.9; }
  to { transform: scaleX(0.72); opacity: 0.5; }
}
@keyframes img-lean {
  from { transform: rotate(-1.6deg) translateX(-1%); }
  to { transform: rotate(3deg) translateX(3.5%); }
}
@keyframes img-pat {
  0%, 100% { transform: rotate(0) translateY(0); }
  45% { transform: rotate(3deg) translateY(6%); }
}
@keyframes img-sleep-nod {
  from { transform: rotate(6deg) translateY(5%); }
  to { transform: rotate(8deg) translateY(8%); }
}

/* 姿势图皮肤：交叉淡入 + 弹性节奏 + 次级摆动，去僵硬 */
.rig-sprite {
  position: relative;
  width: 100%;
  aspect-ratio: 480 / 560;
}
.rig-sprite .ground {
  position: absolute;
  left: 20%;
  right: 20%;
  bottom: 0.5%;
  height: 6%;
  border-radius: 50%;
  background: radial-gradient(ellipse, #7c4a2d38, transparent 70%);
  animation: shadow-breathe 3.6s cubic-bezier(0.45, 0, 0.55, 1) infinite alternate;
  will-change: transform, opacity;
}
.rig-sprite .sprite {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  pointer-events: none;
  user-select: none;
  transform-origin: 50% 94%;
  animation: sp-idle 3.6s cubic-bezier(0.45, 0, 0.55, 1) infinite;
  filter: drop-shadow(0 4px 4px #7c4a2d22);
  will-change: transform, opacity;
  backface-visibility: hidden;
}
.rig-sprite .sprite-prev {
  animation: sp-fade-out 0.3s ease-out forwards;
}
.rig-sprite .sprite-in {
  animation:
    sp-fade-in 0.3s ease-out,
    sp-idle 3.6s cubic-bezier(0.45, 0, 0.55, 1) infinite;
}
.rig-sprite.flip .sprite { scale: -1 1; }
.rig-sprite .fx {
  position: absolute;
  z-index: 3;
  animation: float-up 2.4s ease-in-out infinite;
}
.rig-sprite .heart { right: 4%; top: 6%; font-size: 26px; color: #f28b82; }
.rig-sprite .spark { right: 8%; top: 2%; font-size: 20px; color: #e8a13c; }
.rig-sprite .zzz { right: 2%; top: 0; font-size: 15px; color: #66658d; font-weight: 700; }
.rig-sprite.wave .sprite-in {
  animation: sp-fade-in 0.3s ease-out, sp-rock 1.15s cubic-bezier(0.45, 0, 0.55, 1) infinite;
}
.rig-sprite.happy .sprite-in {
  animation: sp-fade-in 0.3s ease-out, sp-bounce 0.78s cubic-bezier(0.34, 1.3, 0.64, 1) infinite;
}
.rig-sprite.happy .ground { animation: shadow-bounce 0.78s cubic-bezier(0.45, 0, 0.55, 1) infinite; }
.rig-sprite.hug .sprite-in, .rig-sprite.kiss .sprite-in {
  animation: sp-fade-in 0.3s ease-out, sp-lean 2s cubic-bezier(0.45, 0, 0.55, 1) infinite;
}
.rig-sprite.pat .sprite-in {
  animation: sp-fade-in 0.3s ease-out, sp-pat 1.25s cubic-bezier(0.45, 0, 0.55, 1) infinite;
}
.rig-sprite.sleep .sprite-in {
  animation: sp-fade-in 0.3s ease-out, sp-sleep 5.4s cubic-bezier(0.45, 0, 0.55, 1) infinite;
}
.rig-sprite.sad .sprite-in {
  animation: sp-fade-in 0.3s ease-out, sp-sad 6s cubic-bezier(0.45, 0, 0.55, 1) infinite;
  filter: saturate(0.78) drop-shadow(0 4px 4px #7c4a2d22);
}
@keyframes sp-fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes sp-fade-out {
  from { opacity: 1; }
  to { opacity: 0; }
}
@keyframes sp-idle {
  0%, 100% { transform: translate3d(0, 0, 0) scale(1, 1) rotate(0deg); }
  30% { transform: translate3d(0, -0.7%, 0) scale(1.008, 1.02) rotate(0.6deg); }
  55% { transform: translate3d(0, -0.9%, 0) scale(1.01, 1.024) rotate(0.2deg); }
  78% { transform: translate3d(0, -0.3%, 0) scale(1.004, 1.01) rotate(-0.5deg); }
}
@keyframes sp-rock {
  0%, 100% { transform: rotate(-2.6deg) translate3d(0, 0, 0); }
  50% { transform: rotate(2.6deg) translate3d(0, -1.6%, 0) scale(1.005, 1.015); }
}
@keyframes sp-bounce {
  0%, 100% { transform: translate3d(0, 0, 0) scale(1.035, 0.945); }
  35% { transform: translate3d(0, -6.5%, 0) scale(0.975, 1.045) rotate(-1deg); }
  55% { transform: translate3d(0, -7.5%, 0) scale(0.985, 1.03) rotate(1deg); }
  78% { transform: translate3d(0, -1%, 0) scale(1.01, 0.985); }
}
@keyframes sp-lean {
  0%, 100% { transform: rotate(-1.4deg) translate3d(-0.8%, 0, 0) scale(1, 1); }
  50% { transform: rotate(2.6deg) translate3d(2.8%, -0.6%, 0) scale(1.008, 1.018); }
}
@keyframes sp-pat {
  0%, 100% { transform: rotate(0deg) translate3d(0, 0, 0) scale(1, 1); }
  38% { transform: rotate(1.8deg) translate3d(0, 2.2%, 0) scale(1.02, 0.955); }
  62% { transform: rotate(1.2deg) translate3d(0, 1.4%, 0) scale(1.012, 0.975); }
}
@keyframes sp-sleep {
  0%, 100% { transform: translate3d(0, 0, 0) scale(1, 1) rotate(0deg); }
  50% { transform: translate3d(0, -0.5%, 0) scale(1.012, 1.026) rotate(0.4deg); }
}
@keyframes sp-sad {
  0%, 100% { transform: translate3d(0, 0.4%, 0) scale(1.004, 0.992) rotate(0deg); }
  50% { transform: translate3d(0, 0, 0) scale(1, 1) rotate(-0.4deg); }
}
.rig-sprite.stretch .sprite-in {
  animation: sp-fade-in 0.3s ease-out, sp-stretch 2.6s cubic-bezier(0.45, 0, 0.55, 1) infinite;
}
.rig-sprite.tea .sprite-in {
  animation: sp-fade-in 0.3s ease-out, sp-sip 2.2s cubic-bezier(0.45, 0, 0.55, 1) infinite;
}
.rig-sprite.read .sprite-in {
  animation: sp-fade-in 0.3s ease-out, sp-read 3.4s cubic-bezier(0.45, 0, 0.55, 1) infinite;
}
.rig-sprite.dance .sprite-in {
  animation: sp-fade-in 0.3s ease-out, sp-dance 0.9s cubic-bezier(0.45, 0, 0.55, 1) infinite;
}
.rig-sprite.dance .ground { animation: shadow-bounce 0.9s cubic-bezier(0.45, 0, 0.55, 1) infinite; }
@keyframes sp-stretch {
  0%, 100% { transform: scale(1, 1) rotate(0deg); }
  40% { transform: scale(0.985, 1.045) rotate(-1.2deg) translate3d(0, -0.8%, 0); }
  70% { transform: scale(0.99, 1.035) rotate(1.2deg) translate3d(0, -0.6%, 0); }
}
@keyframes sp-sip {
  0%, 100% { transform: rotate(0deg) translate3d(0, 0, 0); }
  45% { transform: rotate(1.6deg) translate3d(0, 1%, 0) scale(1.01, 0.99); }
}
@keyframes sp-read {
  0%, 100% { transform: rotate(-0.8deg) translate3d(0, 0, 0); }
  50% { transform: rotate(0.8deg) translate3d(0, -0.5%, 0) scale(1.006, 1.014); }
}
@keyframes sp-dance {
  0%, 100% { transform: rotate(-3.4deg) translate3d(0, 0, 0) scale(1.02, 0.97); }
  50% { transform: rotate(3.4deg) translate3d(0, -4.5%, 0) scale(0.985, 1.03); }
}
@media (prefers-reduced-motion: reduce) {
  .rig *, .rig-img *, .rig-sprite * {
    animation: none !important;
  }
}
.outfit-on { position:absolute; width:44%; left:28%; top:4%; z-index:3; pointer-events:none; filter:drop-shadow(0 2px 3px #6b3a1e33); }
</style>
