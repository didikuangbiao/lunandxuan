<script setup lang="ts">
import { onMounted, ref } from "vue";
const props = defineProps<{ src: string }>();
const emit = defineEmits<{ ended: [] }>();
const bars = ref<number[]>(Array(36).fill(0.25));
const playing = ref(false);
const progress = ref(0);
const duration = ref(0);
let ctx: AudioContext | undefined;
let buffer: AudioBuffer | undefined;
let source: AudioBufferSourceNode | undefined;
let startedAt = 0;
let offset = 0;
let raf = 0;
async function load() {
  try {
    ctx ??= new AudioContext();
    const r = await fetch(props.src, { credentials: "include" });
    buffer = await ctx.decodeAudioData(await r.arrayBuffer());
    duration.value = buffer.duration;
    const data = buffer.getChannelData(0);
    const step = Math.floor(data.length / 36);
    bars.value = Array.from({ length: 36 }, (_, i) => {
      let peak = 0;
      for (let j = 0; j < step; j += 40)
        peak = Math.max(peak, Math.abs(data[i * step + j] || 0));
      return Math.max(0.12, Math.min(1, peak * 1.6));
    });
  } catch {}
}
onMounted(load);
function tick() {
  if (!playing.value || !ctx) return;
  progress.value = Math.min(duration.value, offset + ctx.currentTime - startedAt);
  raf = requestAnimationFrame(tick);
}
async function toggle() {
  if (playing.value) {
    offset = progress.value;
    source?.stop();
    playing.value = false;
    cancelAnimationFrame(raf);
    return;
  }
  if (!buffer) await load();
  if (!ctx || !buffer) return;
  await ctx.resume();
  source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.onended = () => {
    if (progress.value >= duration.value - 0.05) {
      playing.value = false;
      progress.value = 0;
      offset = 0;
      emit("ended");
    }
  };
  offset = progress.value >= duration.value - 0.05 ? 0 : progress.value;
  startedAt = ctx.currentTime;
  playing.value = true;
  source.start(0, offset);
  tick();
}
const fmt = (s: number) =>
  Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
</script>
<template>
  <div class="wave">
    <button class="wave-btn" @click="toggle" :aria-label="playing ? '暂停' : '播放'">
      {{ playing ? "❚❚" : "▶" }}
    </button>
    <div class="wave-bars" aria-hidden="true">
      <i
        v-for="(b, i) in bars"
        :key="i"
        :class="{ on: duration && i / bars.length <= progress / duration }"
        :style="{ height: 6 + b * 26 + 'px' }"
      ></i>
    </div>
    <span>{{ fmt(progress) }} / {{ fmt(duration) }}</span>
  </div>
</template>
<style scoped>
.wave {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  margin: 8px auto;
  background: #fff4e6;
  border-radius: 16px;
  padding: 8px 12px;
}
.wave-btn {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  background: #b94f40;
  color: #fff;
  font-size: 14px;
  flex-shrink: 0;
}
.wave-bars {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 2px;
  height: 34px;
}
.wave-bars i {
  flex: 1;
  border-radius: 2px;
  background: #e8cdb4;
  transition: background 0.15s;
}
.wave-bars i.on {
  background: #c85a32;
}
.wave span {
  font-size: 12px;
  color: #896d5b;
  white-space: nowrap;
}
</style>
