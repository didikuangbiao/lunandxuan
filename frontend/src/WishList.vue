<script setup lang="ts">
import { computed, ref } from "vue";
import { useHome } from "./store";
const home = useHome();
const text = ref("");
const wishes = computed(() => home.state?.wishList || []);
const name = (uid: number) => home.state?.users[uid - 1]?.name || "";
async function add() {
  const body = text.value.trim();
  if (!body) return home.toast("写下想一起做的事");
  if (await home.send("wish-list", { body })) {
    text.value = "";
    home.toast("愿望记下啦 ✨");
  }
}
async function toggle(id: number, done: number) {
  if (await home.send("wish-list/" + id, { done: !done }, "PUT"))
    home.toast(done ? "重新放回愿望里" : "完成啦，太棒了 🎉");
}
async function remove(id: number) {
  if (await home.send("wish-list/" + id, undefined, "DELETE"))
    home.toast("已删掉这个愿望");
}
</script>
<template>
  <div class="wish">
    <p class="muted">想一起做的事，都写在这里，见面时一件件完成。</p>
    <div class="add">
      <input v-model="text" maxlength="200" placeholder="比如：一起去看海" @keyup.enter="add" />
      <button class="primary" @click="add">记下</button>
    </div>
    <article v-for="w in wishes" :key="w.id" :class="{ done: w.done }">
      <button class="check" :aria-label="w.done ? '取消完成' : '标记完成'" @click="toggle(w.id, w.done)">
        {{ w.done ? "✓" : "" }}
      </button>
      <div>
        <p>{{ w.body }}</p>
        <small>{{ name(w.uid) }} 写下的{{ w.done ? " · 已完成 🎉" : "" }}</small>
      </div>
      <button class="del" aria-label="删除愿望" @click="remove(w.id)">✕</button>
    </article>
    <p v-if="!wishes.length" class="muted">还没有愿望，写下第一个吧 🌠</p>
  </div>
</template>
<style scoped>
.wish { display: grid; gap: 12px; }
.add { display: flex; gap: 8px; }
.add input {
  flex: 1; border-radius: 999px; border: 1.5px solid #e3c9ae;
  padding: 11px 16px; background: #fffdf8; font: inherit;
}
article {
  display: flex; gap: 10px; align-items: center; padding: 12px 14px;
  border-radius: 18px; background: #fff8ee; border: 1px solid #eed9c2;
}
article p { margin: 0; font-weight: 700; }
article small { color: #896d5b; }
article.done p { text-decoration: line-through; opacity: 0.55; }
.check {
  width: 28px; height: 28px; flex: none; border-radius: 50%;
  border: 2px solid #d9a06b; background: #fffdf8; color: #b94f40;
  font-weight: 900; font-size: 15px; line-height: 1;
}
.done .check { background: #b94f40; color: #fff; border-color: #b94f40; }
.del { border: 0; background: none; color: #b08a6d; font-size: 15px; }
.muted { color: #896d5b; margin: 0; }
</style>
