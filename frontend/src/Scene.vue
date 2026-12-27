<script setup lang="ts">
import Sketch from "./Sketch.vue";
import type { Mood } from "./store";
defineProps<{
  moods: Mood[];
  hug: boolean;
  mail: boolean;
  names: string[];
  me: number;
  passive?: boolean;
}>();
defineEmits<{ tap: [id: number] }>();
</script>
<template>
  <div class="scene" :class="{ hug }">
    <button
      v-for="id in [1, 2]"
      :key="id"
      class="animal"
      :class="id === 1 ? 'bear' : 'bunny'"
      :data-weather="moods.find((m) => m.uid === id)?.weather"
      :disabled="!me || passive"
      @click="$emit('tap', id)"
      :aria-label="id === me ? '设置心情' : '抱抱对方'"
    >
      <span class="actor" aria-hidden="true">
        <template v-if="id === 1">
          <img class="body" src="./art/bear-body.png" alt="" />
          <img class="face" src="./art/bear-head.png" alt="" />
          <img class="arm" src="./art/flower.png" alt="" />
        </template>
        <template v-else>
          <img class="body" src="./art/bunny-body.png" alt="" />
          <span class="head">
            <img class="face" src="./art/bunny-head.png" alt="" />
            <img class="ears" src="./art/ears.png" alt="" />
          </span>
        </template>
      </span>
      <span class="tag"
        ><template v-for="m in moods" :key="m.uid"
          ><Sketch v-if="m.uid === id" :name="'天气' + m.weather"
        /></template>
        {{ names[id - 1] }}{{ id === me ? " · 我" : "" }}</span
      >
    </button>
    <img
      v-show="hug"
      class="embrace"
      src="./art/hug.png"
      alt="小熊和小兔抱在一起"
    />
    <img
      v-if="mail && !hug"
      class="letter"
      src="./art/mail.png"
      alt="有待回复的消息"
    />
    <img v-else class="heart" src="./art/love.png" alt="" />
  </div>
</template>
<style scoped>
.scene {
  position: relative;
  aspect-ratio: 1.5;
  isolation: isolate;
  background: url("./art/picnic.jpg") center/cover;
}
.scene img,
.actor,
.head {
  position: absolute;
  pointer-events: none;
  user-select: none;
}
.scene img {
  height: auto;
  border-radius: 0;
}
.animal {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 50%;
  opacity: 1;
  --speed: 6s;
}
.bear {
  left: 0;
}
.bunny {
  right: 0;
}
.actor {
  inset: 0;
  transform-origin: 50% 77%;
  animation: breathe 4.5s ease-in-out infinite;
}
.bunny .actor {
  animation-delay: -1.6s;
}
.bear .body {
  width: 81%;
  left: 13%;
  bottom: 20%;
}
.bear .face {
  width: 62%;
  left: 41%;
  bottom: 46%;
  transform-origin: 44% 89%;
  animation: nod var(--speed) ease-in-out infinite;
}
.bear .arm {
  width: 53%;
  left: 56%;
  bottom: 31%;
  transform-origin: 14% 77%;
  animation: offer var(--speed) ease-in-out infinite;
  z-index: 2;
}
.bunny .body {
  width: 59%;
  left: 1%;
  bottom: 19%;
}
.head {
  width: 43%;
  left: 2%;
  bottom: 43%;
  aspect-ratio: 484/428;
  transform-origin: 60% 84%;
  animation: sniff var(--speed) ease-in-out infinite;
}
.head .face {
  width: 100%;
  left: 0;
  bottom: 0;
}
.head .ears {
  width: 112%;
  left: 55%;
  bottom: -4%;
  transform-origin: 20% 50%;
  animation: listen 3s ease-in-out infinite;
}
.animal[data-weather="0"],
.animal[data-weather="5"] {
  --speed: 3s;
}
.animal:is([data-weather="2"], [data-weather="3"], [data-weather="4"]) {
  --speed: 9s;
}
.animal:active {
  transform: none;
}
.tag {
  position: absolute;
  bottom: 6%;
  left: 62%;
  transform: translateX(-50%) rotate(-2deg);
  padding: 4px 14px;
  border-radius: 45% 35% 40% 34% /55% 60% 48% 45%;
  font-weight: 700;
  font-size: 14px;
  white-space: nowrap;
  background: #fff5e4 url("./art/paper.png");
  box-shadow: 0 2px 3px #70492026;
}
.bunny .tag {
  left: 36%;
  transform: translateX(-50%) rotate(1deg);
}
.hug .actor {
  visibility: hidden;
}
.scene .embrace {
  width: 67%;
  bottom: 9%;
  left: 16.5%;
  animation: snuggle 0.7s ease-out;
}
.scene .letter,
.scene .heart {
  top: 7%;
  left: 48%;
  width: 8%;
  mix-blend-mode: multiply;
  animation: float 3s ease-in-out infinite;
  clip-path: polygon(
    1% 28%,
    22% 16%,
    43% 21%,
    72% 6%,
    94% 11%,
    94% 37%,
    70% 94%,
    32% 79%,
    9% 60%
  );
}
.scene .letter {
  width: 11%;
  left: 46%;
  clip-path: inset(5% round 15%);
}
.hug .heart {
  left: 51%;
  top: 12%;
}
@keyframes breathe {
  50% {
    transform: translateY(-0.8%);
  }
}
@keyframes offer {
  0%,
  18%,
  100% {
    transform: rotate(7deg);
  }
  40%,
  74% {
    transform: rotate(-2deg);
  }
}
@keyframes nod {
  0%,
  100% {
    transform: rotate(-2deg);
  }
  40%,
  74% {
    transform: rotate(1deg);
  }
}
@keyframes sniff {
  0%,
  34%,
  100% {
    transform: rotate(3deg) translateX(1%);
  }
  53%,
  72% {
    transform: rotate(-2deg);
  }
  62% {
    transform: rotate(-2deg);
  }
}
@keyframes listen {
  35%,
  70% {
    transform: rotate(0);
  }
  45% {
    transform: rotate(-5deg);
  }
  55% {
    transform: rotate(3deg);
  }
}
@keyframes float {
  50% {
    transform: translateY(-16%) rotate(9deg);
  }
}
@keyframes snuggle {
  from {
    opacity: 0;
    transform: translateY(1.5%);
  }
}
</style>
