<script setup lang="ts">
import { computed } from "vue";
import { useHome } from "./store";
import { ritual } from "./life";
import { display } from "./date";
import Sleeper from "./Sleeper.vue";
import embrace from "./art/embrace.png";
const home = useHome(),
  s = computed(() => home.state!),
  life = computed(() => s.value.life);
function sleeping(uid: number) {
  return life.value.nights.find((n) => n.uid === uid && n.wake > s.value.now);
}
const mine = computed(() => sleeping(s.value.me)),
  other = computed(() => sleeping(3 - s.value.me));
const memories = computed(() =>
  life.value.nights.filter(
    (n) => n.uid === s.value.me && n.wake <= s.value.now,
  ),
);
function has(a: string) {
  return life.value.nights.some(
    (n) => n.wake > s.value.now && n.actions.some((x) => x.action === a),
  );
}
</script>
<template>
  <div class="bed" :class="{ dark: has('关灯') }">
    <div class="window" aria-hidden="true">
      <i class="moon">☾</i>
      <i class="star s1">✧</i>
      <i class="star s2">⋆</i>
      <i class="star s3">✧</i>
    </div>
    <div class="lamp" aria-hidden="true"><i></i></div>
    <span v-if="has('晚安吻')" class="kiss" aria-hidden="true">♡</span>
    <span v-if="has('摸摸头')" class="pat" aria-hidden="true">✧</span>
    <img v-if="mine && other" class="bed-embrace" :src="embrace" alt="" />
    <div v-else class="pillows" :class="{ both: mine && other }">
      <div
        v-for="i in [1, 2]"
        :key="i"
        class="sleeper"
        :class="{ sleep: !!sleeping(i) }"
      >
        <Sleeper :uid="i" :animal="s.users.find((u) => u.id === i)?.animal" :asleep="!!sleeping(i)" />
        <b v-if="sleeping(i)">z Z</b>
      </div>
    </div>
    <div class="quilt" :class="{ warm: has('盖被子') }">
      <span>✧　♡　✧　♡　✧</span>
    </div>
  </div>
  <p>
    {{
      mine
        ? "晚安 · 免打扰至 " + display(mine.wake).slice(11)
        : "愿你今晚做个好梦"
    }}
  </p>
  <button class="picked" @click="ritual(mine ? 'wake' : 'sleep')">
    {{ mine ? "早安" : "我要睡啦" }}
  </button>
  <label v-if="!mine"
    >自动恢复提醒 · 北京时间<input
      type="time"
      :value="life.alarm"
      @change="ritual('alarm', 0, ($event.target as HTMLInputElement).value)"
  /></label>
  <div v-if="other">
    <p>对方睡着啦，轻一点…</p>
    <button
      v-for="a in ['盖被子', '摸摸头', '晚安吻', '关灯']"
      :key="a"
      :disabled="other.actions.some((x) => x.action === a)"
      @click="ritual(a)"
    >
      {{ a }}
    </button>
  </div>
  <article v-for="n in memories" :key="n.id">
    <h3>早安 · {{ display(n.wake) }}</h3>
    <p v-for="a in n.actions" :key="a.action">
      {{ display(a.at).slice(11) }} · {{ a.action }}
    </p>
    <p>睡着时收到 {{ n.hearts }} 次心跳、{{ n.letters }} 封信</p>
    <button @click="ritual('review', n.id)">看完啦</button>
  </article>
</template>
<style scoped>
.bed {
  position: relative;
  background:
    linear-gradient(#26345c66, #26345c33),
    url("./art/bedroom-watercolor.jpg") center/cover;
  border: 6px solid #a96c48;
  border-radius: 60px 60px 20px 20px;
  overflow: hidden;
  transition: filter 1s;
  color: #fff6ce;
  padding: 14px 10px 0;
  font-size: 25px;
  box-shadow: inset 0 -18px 28px #0003;
}
.dark {
  filter: brightness(0.62) saturate(0.85);
}
.window {
  position: absolute;
  top: 12px;
  right: 16px;
  width: 86px;
  height: 76px;
  border: 5px solid #8a5a3b;
  border-radius: 42px 42px 10px 10px;
  background: linear-gradient(#1d2a52, #46538a);
  box-shadow: inset 0 0 0 3px #f7d9ae55;
}
.window::before,
.window::after {
  content: "";
  position: absolute;
  background: #8a5a3b;
}
.window::before {
  left: 50%;
  top: 0;
  width: 4px;
  height: 100%;
}
.window::after {
  left: 0;
  top: 52%;
  width: 100%;
  height: 4px;
}
.window i {
  position: absolute;
  font-style: normal;
  line-height: 1;
}
.moon {
  left: 10px;
  top: 8px;
  font-size: 27px;
  color: #ffe9a8;
  text-shadow: 0 0 14px #ffe9a8;
}
.star {
  color: #fff3c4;
  animation: twinkle 2.6s ease-in-out infinite alternate;
}
.s1 { right: 12px; top: 10px; font-size: 15px; }
.s2 { right: 24px; top: 40px; font-size: 13px; animation-delay: 0.8s; }
.s3 { left: 14px; bottom: 9px; font-size: 12px; animation-delay: 1.5s; }
.lamp {
  position: absolute;
  left: 18px;
  top: 34px;
  width: 44px;
  height: 58px;
  z-index: 2;
}
.lamp::before {
  content: "";
  position: absolute;
  left: 5px;
  top: 0;
  border-left: 17px solid transparent;
  border-right: 17px solid transparent;
  border-bottom: 30px solid #ffd98e;
  filter: drop-shadow(0 0 18px #ffcf87);
  transition: filter 1s, border-bottom-color 1s;
}
.lamp::after {
  content: "";
  position: absolute;
  left: 20px;
  top: 30px;
  width: 4px;
  height: 24px;
  background: #7c4a2d;
  box-shadow: -11px 24px 0 -1px #7c4a2d, 11px 24px 0 -1px #7c4a2d;
}
.dark .lamp::before {
  border-bottom-color: #9b8d7d;
  filter: none;
}
.kiss,
.pat {
  position: absolute;
  z-index: 4;
  color: #ffb3a7;
  text-shadow: 0 2px 10px #ff8f7d88;
  animation: float-up 2.8s ease-in-out infinite;
}
.kiss { left: 47%; top: 54px; font-size: 30px; }
.pat { right: 31%; top: 44px; font-size: 20px; color: #ffe9a8; }
.pillows {
  display: flex;
  justify-content: center;
  align-items: end;
  height: 178px;
  margin-top: 58px;
  padding: 0 12px;
  background:
    radial-gradient(ellipse at 26% 88%, #fff8ea 0 34%, transparent 35%),
    radial-gradient(ellipse at 74% 88%, #fff8ea 0 34%, transparent 35%),
    linear-gradient(#c98a5e, #a96c48);
  border-radius: 38px 38px 0 0;
  box-shadow: inset 0 10px 0 #e8b083, inset 0 -12px 18px #0002;
}
.sleeper {
  width: 47%;
  position: relative;
  z-index: 1;
}
.sleeper::before {
  content: "";
  position: absolute;
  left: 4%;
  right: 4%;
  bottom: 8px;
  height: 58%;
  background: #fff3dc;
  border: 3px dashed #e8c39a;
  border-radius: 42% 42% 30% 30%;
  box-shadow: 0 6px 12px #7c4a2d33;
  z-index: -1;
}
.pillows.both .sleeper:first-child {
  transform: translateX(16px) rotate(2deg);
}
.pillows.both .sleeper:last-child {
  transform: translateX(-16px) rotate(-2deg);
}
.sleeper :deep(svg) {
  height: 158px;
}
.sleep {
  animation: nest 1.4s both, breathe 3.6s ease-in-out 1.4s infinite alternate;
  transform-origin: 50% 90%;
}
.sleep b {
  position: absolute;
  top: -4%;
  right: 6%;
  color: #fff3c4;
  font-size: 17px;
  text-shadow: 0 2px 8px #26345c;
  animation: float-up 3s ease-in-out infinite;
}
.quilt {
  background:
    radial-gradient(circle at 18% 30%, #ffffff33 0 5px, transparent 6px),
    radial-gradient(circle at 72% 62%, #ffffff2e 0 5px, transparent 6px),
    repeating-linear-gradient(45deg, #8797ba 0 26px, #9db0cc 26px 52px, #c9a7b8 52px 78px, #a8bfa5 78px 104px);
  position: relative;
  z-index: 3;
  margin: -36px -10px 0;
  border-radius: 24px 24px 0 0;
  border-top: 12px solid #fff0e3;
  box-shadow: 0 -4px 0 #e8c39a, inset 0 14px 18px #ffffff38;
  padding: 16px 0 18px;
  text-align: center;
  letter-spacing: 6px;
  transition: transform 0.8s;
}
.quilt span {
  color: #fff8ea;
  text-shadow: 0 2px 6px #5d6b8c88;
}
.warm {
  transform: translateY(-22px);
  box-shadow: 0 25px #96a5c5, 0 -4px 0 #e8c39a;
}
@keyframes nest {
  from { transform: translateY(-12px); }
  to { transform: translateY(16px); }
}
@keyframes breathe {
  from { scale: 1 1; }
  to { scale: 1.012 1.025; }
}
@keyframes twinkle {
  from { opacity: 0.45; }
  to { opacity: 1; }
}
@keyframes float-up {
  0%, 100% { transform: translateY(0); opacity: 0.75; }
  50% { transform: translateY(-9px); opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .star, .kiss, .pat, .sleep, .sleep b, .bed .pillows img {
    animation: none;
  }
}
</style>

<style scoped>
.bed-embrace {
  position: absolute;
  left: 50%;
  bottom: 16%;
  width: 62%;
  transform: translateX(-50%);
  animation: img-breathe 4.2s ease-in-out infinite alternate;
  transform-origin: 50% 94%;
  z-index: 2;
}
</style>
