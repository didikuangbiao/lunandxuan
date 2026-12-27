<script setup lang="ts">
import { computed } from "vue";
import { useHome } from "./store";
import { ritual } from "./life";
import { display } from "./date";
import Sleeper from "./Sleeper.vue";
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
    <span>☾　✧　　⋆</span>
    <div class="pillows">
      <img
        v-if="mine && other"
        class="both"
        src="./art/hug.png"
        alt="相拥入睡"
      />
      <template v-else>
        <div v-for="i in [1, 2]" :key="i" :class="{ sleep: !!sleeping(i) }">
          <Sleeper :bear="i === 1" :asleep="!!sleeping(i)" />
          <b v-if="sleeping(i)">z Z</b>
        </div>
      </template>
    </div>
    <div class="quilt" :class="{ warm: has('盖被子') }">✧　♡　✧</div>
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
  background: linear-gradient(150deg, #223150, #6f6990 60%, #ffbb82);
  border: 6px solid #a96c48;
  border-radius: 60px 60px 20px 20px;
  overflow: hidden;
  transition: filter 1s;
  color: #fff6ce;
  padding: 18px 10px 0;
  font-size: 25px;
}
.dark {
  filter: brightness(0.57);
}
.pillows {
  display: flex;
  justify-content: center;
  align-items: end;
  height: 165px;
  background: #ffebd5;
  border-radius: 35px 35px 0 0;
  margin-top: 14px;
}
.pillows div {
  width: 47%;
  position: relative;
}
.bed .pillows img {
  width: 100%;
  height: 145px;
  object-fit: contain;
  margin: 0;
}
.sleep {
  animation: nest 1.4s both;
}
.sleep b {
  position: absolute;
  top: -12%;
  right: 8%;
  color: #66658d;
  font-size: 17px;
}
.quilt {
  background: repeating-linear-gradient(
    45deg,
    #8a98b9 0 18px,
    #96a5c5 18px 36px
  );
  position: relative;
  margin: -34px -10px 0;
  border-radius: 22px 22px 0 0;
  border-top: 10px solid #fff0e3;
  padding: 18px 0;
  transition: transform 0.8s;
}
.warm {
  transform: translateY(-20px);
  box-shadow: 0 25px #96a5c5;
}
@keyframes nest {
  from {
    transform: translateY(-12px);
  }
  to {
    transform: translateY(18px);
  }
}
</style>
