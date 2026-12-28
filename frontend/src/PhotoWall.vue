<script setup lang="ts">
import { computed, ref } from "vue";
import { useHome } from "./store";
const home = useHome();
const photos = computed(() =>
  (home.state?.diaries || []).filter((d) => d.photo),
);
const big = ref<(typeof photos.value)[number] | null>(null);
const name = (uid: number) => home.state?.users[uid - 1]?.name || "";
</script>
<template>
  <div v-if="big" class="big">
    <img :src="'/api/photos/' + big.photo" alt="日记照片大图" />
    <p>{{ big.day.replaceAll("-", " . ") }} · {{ name(big.uid) }}</p>
    <p v-if="big.body" class="body">{{ big.body }}</p>
    <button class="primary" @click="big = null">回到照片墙</button>
  </div>
  <template v-else>
    <div v-if="photos.length" class="wall">
      <button v-for="d in photos" :key="d.uid + d.day" @click="big = d">
        <img :src="'/api/photos/' + d.photo" loading="lazy" alt="日记照片" />
        <small>{{ d.day.slice(5).replace("-", "/") }}</small>
      </button>
    </div>
    <p v-else class="muted">还没有照片，在日记里留下第一张吧</p>
  </template>
</template>
<style scoped>
.wall { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.wall button {
  padding: 0; border: 0; border-radius: 14px; overflow: hidden;
  position: relative; aspect-ratio: 3/4; background: #f3e2cd; border-radius: 16px;
}
.wall img { width: 100%; height: 100%; object-fit: cover; object-position: center 35%; display: block; }
.wall small {
  position: absolute; left: 6px; bottom: 6px; color: #fff; font-weight: 700;
  text-shadow: 0 1px 4px #0009;
}
.big { display: grid; gap: 10px; text-align: center; }
.big img { width: 100%; max-height: 62vh; object-fit: contain; border-radius: 18px; background: #f3e2cd; }
.big p { margin: 0; font-weight: 700; }
.big .body { font-weight: 400; color: #6b4f3a; }
.muted { color: #896d5b; text-align: center; }
</style>
