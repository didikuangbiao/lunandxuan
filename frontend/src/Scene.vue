<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import Sketch from "./Sketch.vue";
import Character from "./Character.vue";
import { characterFor, type Pose } from "./characters";
import hatKnit from "./art/outfits/hat-knit.png";
import hatStraw from "./art/outfits/hat-straw.png";
import hatFlower from "./art/outfits/hat-flower.png";
import hatParty from "./art/outfits/hat-party.png";
const OUTFITS: Record<string, string> = {
  "hat-knit": hatKnit,
  "hat-straw": hatStraw,
  "hat-flower": hatFlower,
  "hat-party": hatParty,
};
import { cityCoords, useSky } from "./sky";
const { sky, setCity } = useSky();
const places = [
  { id: "meadow", name: "野餐草地" },
  { id: "sea", name: "海边" },
  { id: "snow", name: "雪山" },
  { id: "forest", name: "森林" },
  { id: "city", name: "城市夜景" },
  { id: "autumn", name: "枫叶林" },
  { id: "night", name: "星空湖畔" },
];
const place = ref(localStorage.getItem("world-place") || "meadow");
const placeOpen = ref(false);
let taps = 0; const egg = ref(false);
function sceneTap() { if (++taps >= 5) { egg.value = true; taps = 0; setTimeout(() => egg.value = false, 4000); } }
function pickPlace(id: string) {
  place.value = id;
  localStorage.setItem("world-place", id);
  placeOpen.value = false;
}
const temps = ref<Record<number, number>>({});
async function loadTemps() {
  for (const u of home.state?.users || []) {
    if (!u.city || temps.value[u.id] !== undefined) continue;
    try {
      const local = cityCoords(u.city);
      if (local) {
        const w = await (
          await fetch(`/api/weather?lat=${local[0]}&lon=${local[1]}`, {
            credentials: "include",
          })
        ).json();
        temps.value[u.id] = w.temp;
        continue;
      }
      const g = await (
        await fetch(
          "https://geocoding-api.open-meteo.com/v1/search?count=1&language=zh&name=" +
            encodeURIComponent(u.city),
        )
      ).json();
      const hit = g.results?.[0];
      if (!hit) continue;
      const w = await (
        await fetch(
          `https://api.open-meteo.com/v1/forecast?latitude=${hit.latitude}&longitude=${hit.longitude}&current=temperature_2m`,
        )
      ).json();
      temps.value[u.id] = Math.round(w.current.temperature_2m);
    } catch {}
  }
}
onMounted(loadTemps);
import { useHome, type Mood } from "./store";
const home = useHome();
const props = defineProps<{
  online?: boolean;
  celebrate?: boolean;
  moods: Mood[];
  hug: boolean;
  mail: boolean;
  names: string[];
  me: number;
  passive?: boolean;
  react?: { uid: number; pose: string; selfPose?: string; at: number } | null;
}>();
defineEmits<{ tap: [id: number]; enter: [] }>();
const waveAt = ref(0);
const moodPose = (id: number): Pose => {
  const w = props.moods.find((m) => m.uid === id)?.weather;
  return (["happy", "idle", "sad", "sad", "sad", "happy", "kiss"][
    w ?? 1
  ] || "idle") as Pose;
};
const idleAct = ref<{ uid: number; pose: Pose } | null>(null);
let idleTimer = 0;
const idlePoses: Pose[] = ["stretch","tea","read","dance","wave","happy","umbrella","heart","kiss2","thumb","flower","cool","stretch2","wave2","dance2","tea2","read2","watermelon","guitar","balloon","camera","watering","fishing","bike","icecream","painting","soccer","lantern","rope"] as Pose[];
function scheduleIdle() {
  idleTimer = window.setTimeout(
    () => {
      if (!props.hug && !props.react) {
        const uid = Math.random() < 0.5 ? 1 : 2;
        idleAct.value = {
          uid,
          pose: (() => { const h = new Date().getHours(); const w = sky.value.weather;
          const pool = w === "rain" ? ["rain","umbrella","tea","read"] : w === "snow" ? ["snowball","santa","tea","sleep2"] : h >= 22 || h < 6 ? ["sleep","sleep2","lantern","read"] : h < 10 ? ["stretch","stretch2","wave","yoga"] : idlePoses;
          return pool[Math.floor(Math.random() * pool.length)] as Pose; })(),
        };
        window.setTimeout(() => (idleAct.value = null), 3800);
      }
      scheduleIdle();
    },
    9000 + Math.random() * 9000,
  );
}
onMounted(scheduleIdle);
onUnmounted(() => clearTimeout(idleTimer));
const outfitFor = (id: number) => {
  const o = home.state?.users.find((u) => u.id === id)?.outfit;
  return o ? OUTFITS[o] : "";
};
const poseFor = (id: number): Pose => {
  if (props.react && props.react.uid === id) return props.react.pose as Pose;
  if (props.react && id === props.me && props.react.selfPose)
    return props.react.selfPose as Pose;
  if (id === props.me && Date.now() - waveAt.value < 1500) return "wave";
  const mood = moodPose(id);
  if (idleAct.value?.uid === id && (mood === "idle" || mood === "happy"))
    return idleAct.value.pose;
  return mood;
};
const fxStyle = (n: number) => ({
  left: ((n * 53) % 100) + "%",
  top: 55 + ((n * 29) % 40) + "%",
  animationDelay: -((n * 3.7) % 18) + "s",
  animationDuration: 14 + (n % 7) + "s",
});
const starStyle = (n: number) => ({
  left: ((n * 37) % 96) + "%",
  top: ((n * 23) % 42) + "%",
  animationDelay: (n % 7) * 0.45 + "s",
  width: n % 5 === 0 ? "4px" : "2.5px",
  height: n % 5 === 0 ? "4px" : "2.5px",
});
const dropStyle = (n: number) => {
  const r = (seed: number) => {
    const x = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const snow = sky.value.weather === "snow";
  return {
    left: r(1) * 100 + "%",
    width: snow ? 3 + r(2) * 6 + "px" : undefined,
    height: snow ? 3 + r(2) * 6 + "px" : undefined,
    opacity: 0.45 + r(3) * 0.55,
    animationDuration: (snow ? 7 + r(4) * 7 : 0.7 + r(4) * 0.6) + "s",
    animationDelay: -(r(5) * (snow ? 14 : 1.3)) + "s",
  };
};
const petalStyle = (n: number) => {
  const r = (seed: number) => { const x = Math.sin(n * 91.7 + seed * 271.3) * 43758.5453; return x - Math.floor(x); };
  return { left: r(1) * 100 + "%", animationDuration: 11 + r(2) * 9 + "s", animationDelay: -(r(3) * 20) + "s", opacity: 0.5 + r(4) * 0.5 };
};
const heartStyle = (n: number) => ({
  left: 30 + ((n * 17) % 42) + "%",
  animationDelay: (n % 6) * 0.28 + "s",
  fontSize: 13 + (n % 4) * 5 + "px",
});
async function askCity() {
  const name = window.prompt("输入你所在的城市（只存在你的手机里，不获取定位）", localStorage.getItem("sky-city") || "");
  if (name?.trim()) {
    const ok = await setCity(name.trim());
    if (ok) await home.send("city", { city: name.trim() }, "PUT");
    else window.alert("没找到这个城市，换个写法试试");
  }
}
function onTap(id: number) {
  if (id === props.me) waveAt.value = Date.now();
}
</script>
<template>
  <div
    class="scene"
    @click.self="sceneTap(); $emit('enter')"
    :class="[{ hug }, 'phase-' + sky.phase, 'wx-' + sky.weather]"
  >
    <div class="sky-tint" aria-hidden="true"></div>
    <div
      class="sunmoon"
      aria-hidden="true"
      :style="{ left: sky.sunX + '%', top: sky.sunY + '%' }"
    ></div>
    <div v-if="sky.phase === 'night'" class="stars" aria-hidden="true">
      <i v-for="n in 26" :key="n" :style="starStyle(n)"></i>
    </div>
    <div
      v-if="sky.weather === 'rain' || sky.weather === 'snow'"
      class="precip"
      aria-hidden="true"
    >
      <i v-for="n in 36" :key="n" :style="dropStyle(n)"></i>
    </div>
    <div
      v-if="sky.weather === 'cloudy' || sky.weather === 'rain' || sky.weather === 'fog'"
      class="clouds"
      aria-hidden="true"
    >
      <i class="cloud c1"></i><i class="cloud c2"></i><i class="cloud c3"></i>
    </div>
    <button class="enter-world" @click.stop="$emit('enter')" aria-label="进入我们的世界"><img class="doodle" src="./art/doodles/expand.svg" alt="" /></button>
    <button class="sky-label" @click.stop="askCity">
      {{ sky.city ? sky.city + " " : "" }}{{ sky.label
      }}{{ sky.temp !== undefined ? " " + sky.temp + "°" : "" }}
    </button>
    <div v-if="celebrate || egg" class="petals" aria-hidden="true">
      <i v-for="n in 14" :key="n" :style="petalStyle(n)"></i>
    </div>
    <div v-if="hug" class="hug-hearts" aria-hidden="true">
      <i v-for="n in 12" :key="n" :style="heartStyle(n)">♥</i>
    </div>
    <button
      v-for="id in [1, 2]"
      :key="id"
      class="animal"
      :class="id === 1 ? 'bear' : 'bunny'"
      :data-weather="moods.find((m) => m.uid === id)?.weather"
      :disabled="!me || passive"
      @click="onTap(id); $emit('tap', id)"
      :aria-label="id === me ? '设置心情' : '抱抱对方'"
    >
      <span class="actor" aria-hidden="true">
        <i class="ground-shadow"></i>
        
        <Character
          :character="characterFor(id, home.state?.users.find((u) => u.id === id)?.animal, home.state?.users.find((u) => u.id === id)?.outfit)"
          :pose="poseFor(id)"
          :flip="id === 2"
          :outfit="outfitFor(id)"
        />
      </span>
      <span class="tag"
        ><template v-for="m in moods" :key="m.uid"
          ><Sketch v-if="m.uid === id" :name="'天气' + m.weather"
        /></template>
        {{ names[id - 1] }}{{ id === me ? " · 我" : ""
        }}<template
          v-if="home.state?.users.find((u) => u.id === id)?.city"
        >
          · {{ home.state?.users.find((u) => u.id === id)?.city
          }}{{ temps[id] !== undefined ? " " + temps[id] + "°" : "" }}</template
        ></span
      >
    </button>

    <Transition name="embrace-fade">
      <img
        v-if="hug"
        class="embrace"
        src="./art/embrace.png"
        alt="小熊和小兔抱在一起"
      />
    </Transition>
    <img
      v-if="mail && !hug"
      class="letter"
      src="./art/doodles/letter.svg"
      alt="有待回复的消息"
    />
    <img v-else class="heart" src="./art/doodles/heart.svg" alt="" />
  </div>
</template>
<style scoped>
.scene {
  position: relative;
  aspect-ratio: 1.5;
  isolation: isolate;
  overflow: hidden;
  border-radius: 24px;
  background: url("./art/picnic-watercolor.jpg") center/cover;
  transition: filter 1.2s ease;
}
.sky-tint {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  transition: background 1.2s ease;
}
.phase-dawn .sky-tint {
  background: linear-gradient(180deg, #ffb37a55, #ffd9a033 45%, transparent 75%);
}
.phase-dusk .sky-tint {
  background: linear-gradient(180deg, #ff8c5a66, #c65d7b44 50%, #3b3a6b33);
}
.phase-night .sky-tint {
  background: linear-gradient(180deg, #141a4d99, #232a6b77 55%, #10163f88);
}
.wx-rain .sky-tint, .wx-fog .sky-tint {
  background: linear-gradient(180deg, #5a6b7d66, #7d8b9966);
  backdrop-filter: saturate(0.75);
}
.phase-night .actor { filter: brightness(0.82) saturate(0.9); }
.phase-dawn .actor, .phase-dusk .actor {
  filter: brightness(1.02) saturate(1.08) sepia(0.14);
}
.wx-rain .actor, .wx-fog .actor { filter: saturate(0.85) brightness(0.96); }
.actor { transition: filter 1.2s ease; }
.sunmoon {
  position: absolute;
  z-index: 1;
  width: 34px;
  height: 34px;
  margin: -17px;
  border-radius: 50%;
  pointer-events: none;
  transition: left 1.2s ease, top 1.2s ease;
}
.phase-day .sunmoon, .phase-dawn .sunmoon, .phase-dusk .sunmoon {
  background: radial-gradient(circle, #fff6c9 0 38%, #ffd964 55%, #ffb84d00 72%);
  box-shadow: 0 0 34px 12px #ffdf7e88;
}
.phase-night .sunmoon {
  background: radial-gradient(circle at 38% 38%, #fffdf2, #e8e4c9 70%);
  box-shadow: 0 0 22px 6px #cfd6ff66;
}
.stars i {
  position: absolute;
  z-index: 1;
  border-radius: 50%;
  background: #fffbe8;
  animation: twinkle 2.6s ease-in-out infinite alternate;
  pointer-events: none;
}
@keyframes twinkle {
  from { opacity: 0.25; transform: scale(0.8); }
  to { opacity: 1; transform: scale(1.25); }
}
.precip i {
  position: absolute;
  top: -6%;
  z-index: 3;
  pointer-events: none;
  animation: fall linear infinite;
}
.wx-rain .precip i {
  width: 2px;
  height: 15px;
  border-radius: 2px;
  background: linear-gradient(#bcd7f2cc, #7fa8cf66);
  transform: rotate(12deg);
}
.wx-snow .precip i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #ffffffdd;
  animation-name: snowfall;
}
@keyframes fall {
  to { transform: translate3d(-40px, 62vh, 0) rotate(12deg); }
}
@keyframes snowfall {
  0% { transform: translate3d(0, 0, 0); }
  50% { transform: translate3d(14px, 55vh, 0); }
  100% { transform: translate3d(-8px, 110vh, 0); }
}
.clouds .cloud {
  position: absolute;
  z-index: 1;
  width: 34%;
  height: 13%;
  border-radius: 999px;
  background: radial-gradient(ellipse, #ffffffcc, #ffffff00 72%);
  pointer-events: none;
  animation: drift 26s ease-in-out infinite alternate;
}
.cloud.c1 { left: 2%; top: 3%; }
.cloud.c2 { left: 38%; top: 0; animation-duration: 34s; }
.cloud.c3 { left: 68%; top: 6%; animation-duration: 29s; }
.wx-rain .clouds .cloud { background: radial-gradient(ellipse, #8b9babd9, #8b9bab00 72%); }
@keyframes drift {
  from { transform: translateX(-4%); }
  to { transform: translateX(7%); }
}
.sky-label {
  position: absolute;
  right: 10px;
  top: 8px;
  z-index: 4;
  font-size: 11px;
  font-weight: 700;
  color: #6b4a2f;
  background: #fff8eacc;
  border-radius: 999px;
  padding: 2px 9px;
  pointer-events: none;
}
.phase-night .sky-label { color: #e8e4c9; background: #232a6bcc; }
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
  width: 58%;
  left: 21%;
  bottom: 17%;
  z-index: 2;
  display: block;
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
  left: 50%;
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
  left: 50%;
  transform: translateX(-50%) rotate(1deg);
}
.actor { transition: opacity 0.45s ease, transform 0.45s ease; }
.hug .actor { opacity: 0; pointer-events: none; }
.embrace-fade-enter-active, .embrace-fade-leave-active {
  transition: opacity 0.5s ease, transform 0.5s ease;
}
.embrace-fade-enter-from, .embrace-fade-leave-to {
  opacity: 0;
  transform: translateY(3%) scale(0.94);
}
.scene .embrace {
  width: 56%;
  left: 22%;
  bottom: 10%;
  z-index: 2;
  animation: img-breathe 3.8s ease-in-out infinite alternate;
  transform-origin: 50% 94%;
}
.actor { transition: transform 0.5s ease; }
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
.scene.place-autumn { background-image: url("./art/scene-autumn.jpg") !important; background-size: cover !important; }
.scene.place-night { background-image: url("./art/scene-night.jpg") !important; background-size: cover !important; }
</style>

<style scoped>
.ground-shadow {
  position: absolute;
  left: 14%;
  right: 14%;
  bottom: 1.5%;
  height: 7%;
  border-radius: 50%;
  background: radial-gradient(ellipse, #3d5a2a55, transparent 70%);
  z-index: -1;
}
.online-heart {
  position: absolute;
  top: -9%;
  right: 38%;
  color: #e47863;
  font-size: 17px;
  font-style: normal;
  animation: heartbeat 1.6s ease-in-out infinite;
  text-shadow: 0 1px 4px #fff;
}
@keyframes heartbeat {
  0%, 100% { transform: scale(1); }
  30% { transform: scale(1.28); }
}
.petals i {
  position: absolute;
  top: -5%;
  z-index: 3;
  width: 11px;
  height: 8px;
  border-radius: 80% 0 80% 0;
  background: #f6b8c4cc;
  pointer-events: none;
  animation: petal-fall 5.5s linear infinite;
}
@keyframes petal-fall {
  0% { transform: translate3d(0, 0, 0) rotate(0); opacity: 0; }
  12% { opacity: 1; }
  100% { transform: translate3d(-46px, 46vh, 0) rotate(320deg); opacity: 0.25; }
}
.hug-hearts i {
  position: absolute;
  bottom: 34%;
  z-index: 4;
  color: #e47863;
  font-style: normal;
  pointer-events: none;
  animation: heart-rise 2.2s ease-out infinite;
  opacity: 0;
}
@keyframes heart-rise {
  0% { transform: translateY(0) scale(0.7); opacity: 0; }
  25% { opacity: 1; }
  100% { transform: translateY(-88px) scale(1.15); opacity: 0; }
}
</style>

<style scoped>
.enter-world {
  position: absolute;
  left: 12px;
  top: 10px;
  z-index: 6;
  width: 36px;
  height: 36px;
  padding: 0;
  font-size: 17px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 700;
  color: #55382d;
  background: linear-gradient(135deg, #ffffff66, #ffffff2e);
  -webkit-backdrop-filter: blur(14px) saturate(1.8);
  backdrop-filter: blur(14px) saturate(1.8);
  border: 1px solid #ffffff90;
  box-shadow: inset 0 1px 0 #ffffffd9, 0 8px 20px #5a3a1a26;
}
</style>

<style scoped>
.env-freezing .sky-tint {
  background: linear-gradient(#bcd8f255, #eef6ff88 55%, #ffffffcc);
  backdrop-filter: saturate(0.55) brightness(1.12);
}
.env-freezing::after {
  content: "";
  position: absolute;
  left: 0; right: 0; bottom: 0;
  height: 34%;
  background: linear-gradient(transparent, #ffffffd9 45%, #ffffff);
  pointer-events: none;
  z-index: 1;
}
.env-cold .sky-tint {
  background: linear-gradient(#a8c4e033, transparent 60%);
  backdrop-filter: saturate(0.75);
}
.env-hot .sky-tint {
  background: linear-gradient(#ffd98a44, transparent 55%);
  backdrop-filter: saturate(1.15) brightness(1.05);
}
</style>

<style scoped>
.place-btn {
  position: absolute;
  right: 12px;
  top: 48px;
  z-index: 6;
  padding: 6px 12px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 700;
  color: #55382d;
  background: linear-gradient(135deg, #ffffff66, #ffffff2e);
  -webkit-backdrop-filter: blur(14px) saturate(1.8);
  backdrop-filter: blur(14px) saturate(1.8);
  border: 1px solid #ffffff90;
  box-shadow: inset 0 1px 0 #ffffffd9, 0 8px 20px #5a3a1a26;
}
.place-menu {
  position: absolute;
  right: 12px;
  top: 86px;
  z-index: 7;
  display: grid;
  gap: 4px;
  padding: 8px;
  border-radius: 18px;
  background: #fff9eff2;
  box-shadow: 0 16px 40px #5a3a1a33;
}
.place-menu button {
  padding: 8px 16px;
  border-radius: 12px;
  font-weight: 700;
  text-align: left;
}
.place-menu button.picked { background: #b94f40; color: #fff; }
.fx-layer { position: absolute; inset: 0; z-index: 1; pointer-events: none; overflow: hidden; }
.fx-layer i {
  position: absolute;
  width: 7px; height: 7px;
  border-radius: 60% 0 60% 0;
  background: #ffd7e6cc;
  animation: fx-drift linear infinite;
}
@keyframes fx-drift {
  0% { transform: translate3d(0, 0, 0) rotate(0deg); opacity: 0; }
  15% { opacity: 0.9; }
  85% { opacity: 0.7; }
  100% { transform: translate3d(-46px, -120px, 0) rotate(260deg); opacity: 0; }
}
.place-sea { background: linear-gradient(#aee3f5 0 42%, #5fb8d8 42% 62%, #f7e3b0 62% 100%); }
.place-sea .fx-layer i { background: #ffffffb3; border-radius: 50%; }
.place-snow { background: linear-gradient(#cfe6f7 0 45%, #eef6ff 45% 100%); }
.place-snow .fx-layer i { background: #ffffff; border-radius: 50%; }
.place-forest { background: linear-gradient(#b7dcae 0 40%, #5d8f57 40% 100%); }
.place-forest .fx-layer i { background: #ffe98acc; border-radius: 50%; box-shadow: 0 0 8px #ffe98a; }
.place-city { background: linear-gradient(#1d2440 0 55%, #39406b 55% 100%); }
.place-city .fx-layer i { background: #ffd98a; border-radius: 2px; box-shadow: 0 0 7px #ffd98a; }
@media (prefers-reduced-motion: reduce) { .fx-layer i { animation: none; } }
</style>

<style scoped>
.env-freezing .sky-tint {
  background: linear-gradient(#9fc6ee66, #e8f3ff99 50%, #ffffff) !important;
  backdrop-filter: saturate(0.35) brightness(1.18) hue-rotate(-8deg) !important;
}
.env-freezing::after {
  height: 46% !important;
  background: linear-gradient(transparent, #ffffffee 38%, #ffffff) !important;
  z-index: 1;
}
</style>

<style scoped>
.scene.wx-snow, .scene.env-freezing {
  background-image: url("./art/picnic-snow.jpg") !important;
}
.scene.wx-rain {
  background-image: url("./art/picnic-rain.jpg") !important;
}
.wx-snow .precip i {
  width: 6px !important;
  height: 6px !important;
  border-radius: 50% !important;
  background: #ffffff !important;
  box-shadow: 0 0 6px #ffffffcc;
  animation-name: snow-drift !important;
  animation-timing-function: linear !important;
  animation-iteration-count: infinite !important;
}
@keyframes snow-drift {
  0% { transform: translate3d(0, -4vh, 0); opacity: 0; }
  10% { opacity: 0.95; }
  25% { transform: translate3d(18px, 16vh, 0); }
  50% { transform: translate3d(-14px, 34vh, 0); }
  75% { transform: translate3d(16px, 52vh, 0); opacity: 0.9; }
  100% { transform: translate3d(-8px, 72vh, 0); opacity: 0; }
}
</style>

<style scoped>
.outfit {
  position: absolute;
  width: 34%;
  left: 33%;
  bottom: 52%;
  z-index: 3;
  pointer-events: none;
  filter: drop-shadow(0 3px 4px #6b3a1e33);
}
</style>
