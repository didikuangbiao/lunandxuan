<script setup lang="ts">
import { computed, ref } from "vue";
import { useHome } from "./store";
import type { Life } from "./life";

const props = defineProps<{ life?: Life; names: string[]; tab: "capsule" | "game" | "review" }>();
const home = useHome();
const me = computed(() => home.state?.me || 1);
const tab = computed(() => props.tab);

// 时光胶囊
const body = ref("");
const due = ref("");
async function bury() {
  if (!body.value.trim() || !due.value) return home.toast("写点什么，并选日期");
  const ts = Math.floor(new Date(due.value + "T09:00:00").getTime() / 1000);
  await home.send("capsule", { body: body.value.trim(), due: ts });
  body.value = "";
  home.toast("胶囊埋好啦，到日子才能打开");
}
const fmt = (ts: number) =>
  new Date(ts * 1000).toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });

// 猜拳
const hands = ["✊ 石头", "✌️ 剪刀", "🖐 布"];
const rounds = computed(() => {
  const list = [...(props.life?.rps || [])].reverse();
  const out: { mine?: number; theirs?: number; result?: string }[] = [];
  for (const r of list) {
    let round = out[out.length - 1];
    if (!round || (round.mine !== undefined && round.theirs !== undefined)) {
      round = {};
      out.push(round);
    }
    if (r.uid === me.value && round.mine === undefined) round.mine = r.choice;
    else if (r.uid !== me.value && round.theirs === undefined)
      round.theirs = r.choice;
    else {
      round = {};
      out.push(round);
      if (r.uid === me.value) round.mine = r.choice;
      else round.theirs = r.choice;
    }
    if (round.mine !== undefined && round.theirs !== undefined) {
      const d = (round.mine - round.theirs + 3) % 3;
      round.result = d === 0 ? "平局" : d === 2 ? "你赢啦，奶茶对方请" : "你输啦，请奶茶";
    }
  }
  return out.reverse();
});
const waiting = computed(
  () => rounds.value[0] && rounds.value[0].mine !== undefined && rounds.value[0].theirs === undefined,
);
async function play(choice: number) {
  await home.send("rps", { choice });
  home.toast("出拳啦，等对方");
}

// 年度回顾
const stats = computed(() => {
  const s = home.state;
  const life = props.life;
  return [
    { label: "声音日记", value: life?.keepsakes.filter((k) => k.mime?.startsWith("audio")).length || 0 },
    { label: "种下的花", value: life?.flowers.length || 0 },
    { label: "时光胶囊", value: life?.capsules.length || 0 },
    { label: "猜拳局数", value: rounds.value.filter((r) => r.result).length },
    { label: "抱抱与互动", value: s?.alerts?.length || 0 },
  ];
});
</script>

<template>
  <section class="play">

    <div v-if="tab === 'capsule'">
      <textarea v-model="body" rows="4" placeholder="写给未来的我们……" />
      <label>打开日期 <input type="date" v-model="due" /></label>
      <button class="primary" @click="bury">埋下胶囊</button>
      <article v-for="c in life?.capsules" :key="c.id" class="capsule">
        <strong>{{ names[c.uid - 1] }} 的胶囊</strong>
        <p v-if="c.body">{{ c.body }}</p>
        <p v-else>🔒 {{ fmt(c.due) }} 才能打开</p>
      </article>
      <p v-if="!life?.capsules.length" class="muted">还没有胶囊，埋下第一个吧。</p>
    </div>

    <div v-else-if="tab === 'game'">
      <p class="muted">{{ waiting ? "已出拳，等对方出拳揭晓" : "选一个出拳，双方都出完才揭晓" }}</p>
      <div class="hands">
        <button v-for="(h, i) in hands" :key="h" @click="play(i)">{{ h }}</button>
      </div>
      <article v-for="(r, i) in rounds.slice(0, 8)" :key="i" class="capsule">
        <span>你：{{ r.mine !== undefined ? hands[r.mine] : "未出" }}</span>
        <span>对方：{{ r.theirs !== undefined && r.result ? hands[r.theirs] : "未揭晓" }}</span>
        <strong v-if="r.result">{{ r.result }}</strong>
      </article>
    </div>

    <div v-else>
      <div class="stats">
        <div v-for="s in stats" :key="s.label">
          <strong>{{ s.value }}</strong>
          <span>{{ s.label }}</span>
        </div>
      </div>
      <p class="muted">每一天都在攒，到了年底这里会变成你们的年度长图。</p>
    </div>
  </section>
</template>

<style scoped>
.play { display: grid; gap: 14px; }
.play-tabs { display: flex; gap: 8px; }
.play-tabs button {
  flex: 1; padding: 10px 4px; border-radius: 999px; font-weight: 700;
  background: #fff8ee; border: 1.5px solid #e3c9ae;
}
.play-tabs button.picked { background: #b94f40; color: #fff; border-color: #b94f40; }
textarea, input[type="date"] {
  width: 100%; border-radius: 16px; border: 1.5px solid #e3c9ae;
  padding: 12px; background: #fffdf8; font: inherit;
}
.capsule {
  display: grid; gap: 6px; padding: 14px; border-radius: 18px;
  background: #fff8ee; border: 1px solid #eed9c2;
}
.hands { display: flex; gap: 8px; }
.hands button {
  flex: 1; padding: 16px 4px; border-radius: 18px; font-size: 16px; font-weight: 700;
  background: #fff8ee; border: 1.5px solid #e3c9ae;
}
.stats { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
.stats div {
  display: grid; gap: 2px; padding: 16px; border-radius: 18px; text-align: center;
  background: #fff8ee; border: 1px solid #eed9c2;
}
.stats strong { font-size: 28px; color: #b94f40; }
.muted { color: #896d5b; }
</style>
