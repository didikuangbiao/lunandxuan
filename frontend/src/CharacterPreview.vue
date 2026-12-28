<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useHome } from "./store";
import Character from "./Character.vue";
import { characters, type Pose } from "./characters";
import hatKnit from "./art/outfits/hat-knit.png";
import hatStraw from "./art/outfits/hat-straw.png";
import hatFlower from "./art/outfits/hat-flower.png";
import hatParty from "./art/outfits/hat-party.png";
const outfits = [
  { id: "", name: "不戴", img: "" },
  { id: "hat-knit", name: "毛线帽", img: hatKnit },
  { id: "hat-straw", name: "草帽", img: hatStraw },
  { id: "hat-flower", name: "花环", img: hatFlower },
  { id: "hat-party", name: "派对帽", img: hatParty },
];

const poses: { id: Pose; label: string }[] = [
  { id: "idle", label: "待机" },
  { id: "wave", label: "挥手" },
  { id: "happy", label: "开心" },
  { id: "hug", label: "抱抱" },
  { id: "kiss", label: "亲亲" },
  { id: "pat", label: "摸摸头" },
  { id: "sleep", label: "睡觉" },
  { id: "sad", label: "难过" },
  { id: "stretch", label: "伸懒腰" },
  { id: "tea", label: "喝奶茶" },
  { id: "read", label: "看书" },
  { id: "dance", label: "跳舞" },
];
const pose = ref<Pose>("wave");
const home = useHome();
const mine = computed(
  () =>
    home.state?.users.find((u) => u.id === home.state?.me)?.animal ||
    (home.state?.me === 1 ? "bear" : "bunny"),
);
const theirs = computed(
  () => home.state?.users.find((u) => u.id !== home.state?.me)?.animal,
);
const myOutfit = computed(
  () => home.state?.users.find((u) => u.id === home.state?.me)?.outfit || "",
);
async function pickOutfit(id: string) {
  if (await home.send("outfit", { outfit: id }, "PUT"))
    home.toast(id ? "戴好啦" : "摘掉啦");
}
async function pick(id: string) {
  if (id === mine.value) return;
  if (await home.send("character", { animal: id }, "PUT"))
    home.toast("换好啦，你现在是" + characters[id].name);
}
let timer = 0;
onMounted(() => {
  timer = window.setInterval(() => {
    const i = poses.findIndex((p) => p.id === pose.value);
    pose.value = poses[(i + 1) % poses.length].id;
  }, 2600);
});
onUnmounted(() => clearInterval(timer));
</script>
<template>
  <section class="preview">
    <h3>选你的角色</h3>
    <p>
      点一只换成你的角色，对方看到的也是这一只。动作会自动轮播预览。
    </p>
    <div class="grid">
      <figure
        v-for="c in characters"
        :key="c.id"
        :class="{ mine: mine === c.id, theirs: theirs === c.id }"
        @click="pick(c.id)"
      >
        <Character :character="c" :pose="pose" />
        <figcaption>
          {{ c.name
          }}<small>{{
            mine === c.id ? "我" : theirs === c.id ? "对方" : c.poses ? "点我换" : "待出图"
          }}</small>
        </figcaption>
      </figure>
    </div>
    <h3 style="margin-top: 14px">选你的服装</h3>
    <div class="outfits">
      <figure
        v-for="o in outfits"
        :key="o.id"
        :class="{ mine: myOutfit === o.id }"
        @click="pickOutfit(o.id)"
      >
        <img v-if="o.img" :src="o.img" alt="" />
        <span v-else class="no-hat">✕</span>
        <figcaption>{{ o.name }}</figcaption>
      </figure>
    </div>
    <div class="poses">
      <button
        v-for="p in poses"
        :key="p.id"
        :class="{ active: pose === p.id }"
        @click="pose = p.id"
      >
        {{ p.label }}
      </button>
    </div>
  </section>
</template>
<style scoped>
.preview {
  margin: 14px 0;
  padding: 12px;
  border-radius: 18px;
  background: #fff8ea;
  box-shadow: inset 0 0 0 1px #ecd9bd;
}
.preview h3 {
  margin: 0 0 4px;
  font-size: 16px;
}
.preview p {
  margin: 0 0 8px;
  font-size: 13px;
  opacity: 0.75;
}
.grid {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 4px;
}
figure {
  margin: 0;
  text-align: center;
  cursor: pointer;
  border-radius: 14px;
  padding: 4px 2px;
  transition: background 0.25s ease, transform 0.25s ease;
}
figure:active { transform: scale(0.94); }
figure.mine { background: #f6dfc4; box-shadow: inset 0 0 0 2px #d99a5b; }
figure.theirs { box-shadow: inset 0 0 0 2px #e5b7c8; }
figcaption {
  font-size: 12px;
  font-weight: 700;
}
figcaption small {
  display: block;
  font-size: 10px;
  font-weight: 400;
  opacity: 0.65;
}
.poses {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}
.poses button {
  padding: 5px 10px;
  border-radius: 999px;
  font-size: 13px;
}
.poses button.active {
  background: #b85c38;
  color: #fff;
}
.outfits { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px; }
.outfits img { width: 100%; height: 52px; object-fit: contain; }
.no-hat { display: block; height: 52px; line-height: 52px; opacity: 0.5; }
</style>
