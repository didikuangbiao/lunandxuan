<script setup lang="ts">
import Sketch from "./Sketch.vue";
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
// One request id per draft: a retry after a network failure reuses it, so
// the server dedupes instead of burying the capsule twice. The draft and
// id are kept until the server confirms the save; if the draft is edited
// after a lost response, the store rebinds a fresh id to the new content
// snapshot instead of reusing this one for different content.
let draftId = "";
async function bury() {
  if (!body.value.trim() || !due.value) return home.toast("写点什么，并选日期");
  const ts = Math.floor(new Date(due.value + "T09:00:00").getTime() / 1000);
  draftId ||= crypto.randomUUID();
  if (await home.send("capsule", { body: body.value.trim(), due: ts, request_id: draftId })) {
    body.value = "";
    draftId = "";
    home.toast("胶囊埋好啦，到日子才能打开");
  }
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
    if (r.uid === me.value && round.mine === undefined) round.mine = r.choice ?? undefined;
    else if (r.uid !== me.value && round.theirs === undefined)
      round.theirs = r.choice ?? undefined;
    else {
      round = {};
      out.push(round);
      if (r.uid === me.value) round.mine = r.choice ?? undefined;
      else round.theirs = r.choice ?? undefined;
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
// One immutable snapshot per unconfirmed throw. If the response is
// lost, retrying reuses the same choice + request_id, so the server
// returns the recorded round even if the peer has since played —
// it can never open a new round. The snapshot clears only when the
// server confirms; until then any tap retries the pending throw.
let pendingThrow: { choice: number; request_id: string } | null = null;
async function play(choice: number) {
  pendingThrow ??= { choice, request_id: crypto.randomUUID() };
  if (await home.send("rps", { ...pendingThrow })) {
    pendingThrow = null;
    home.toast("出拳啦，等对方");
  }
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

// 月度回顾长图
const posterImg = ref("");
function makePoster() {
  const s = home.state;
  if (!s) return;
  const month = s.today.slice(0, 7);
  const inMonth = (d?: string | null) => !!d && d.startsWith(month);
  const tsInMonth = (ts: number) =>
    new Date(ts * 1000).toISOString().slice(0, 7) === month ||
    new Date(ts * 1000).toLocaleDateString("sv-SE").startsWith(month);
  const loveDays = s.couple.start
    ? Math.floor((Date.parse(s.today) - Date.parse(s.couple.start)) / 86400000) + 1
    : 0;
  const rows: [string, number][] = [
    ["相爱天数", loveDays],
    ["本月日记", s.diaries.filter((d) => inMonth(d.day)).length],
    ["本月心情", s.moods.filter((m) => inMonth(m.day)).length],
    ["本月问答", s.questions.filter((q) => inMonth(q.day)).length],
    ["本月照片", s.diaries.filter((d) => inMonth(d.day) && d.photo).length],
    ["声音日记", props.life?.keepsakes.filter((k) => k.mime?.startsWith("audio") && tsInMonth(k.at)).length || 0],
    ["种下的花", props.life?.flowers.length || 0],
    ["猜拳局数", rounds.value.filter((r) => r.result).length],
  ];
  const W = 750, H = 1180;
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d")!;
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, "#fff3e0"); grad.addColorStop(1, "#ffe0d6");
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = "center";
  ctx.fillStyle = "#b94f40";
  ctx.font = "900 64px sans-serif";
  ctx.fillText("同一天", W / 2, 130);
  ctx.fillStyle = "#6b4f3a";
  ctx.font = "700 36px sans-serif";
  const [y, m] = month.split("-");
  ctx.fillText(y + " 年 " + Number(m) + " 月 · 我们的回顾", W / 2, 195);
  ctx.font = "40px sans-serif";
  ctx.fillText("♥", W / 2, 265);
  rows.forEach(([label, value], i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = 70 + col * 330, yy = 330 + row * 185;
    ctx.fillStyle = "#fffaf2";
    ctx.beginPath(); ctx.roundRect(x, yy, 290, 150, 28); ctx.fill();
    ctx.fillStyle = "#b94f40";
    ctx.font = "900 58px sans-serif";
    ctx.fillText(String(value), x + 145, yy + 78);
    ctx.fillStyle = "#896d5b";
    ctx.font = "700 30px sans-serif";
    ctx.fillText(label, x + 145, yy + 122);
  });
  ctx.fillStyle = "#6b4f3a";
  ctx.font = "700 32px sans-serif";
  ctx.fillText(props.names.join(" ♡ "), W / 2, H - 90);
  ctx.font = "26px sans-serif";
  ctx.fillStyle = "#a07a5f";
  ctx.fillText("每一天，都和你在一起", W / 2, H - 45);
  posterImg.value = cv.toDataURL("image/png");
}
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
        <p v-else><Sketch name="保密" /> {{ fmt(c.due) }} 才能打开</p>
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
      <button class="primary" @click="makePoster">生成本月回顾长图</button>
      <template v-if="posterImg">
        <img :src="posterImg" alt="月度回顾长图" class="poster" />
        <a :href="posterImg" class="primary" download="同一天-月度回顾.png">下载长图</a>
        <p class="muted">也可以长按图片保存</p>
      </template>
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
.poster { width: 100%; border-radius: 18px; }
</style>
