<script setup lang="ts">
import { onUnmounted, ref } from "vue";
import { useHome } from "./store";
const file = defineModel<File>();
const home = useHome(),
  url = ref(""),
  recording = ref(false),
  waiting = ref(false);
const playing = ref(false);
const progress = ref(0);
const duration = ref(0);
let audioCtx: AudioContext | undefined;
let source: AudioBufferSourceNode | undefined;
let decoded: AudioBuffer | undefined;
let startedAt = 0;
let offset = 0;
let raf = 0;
function tick() {
  if (!playing.value || !audioCtx) return;
  progress.value = Math.min(
    duration.value,
    offset + audioCtx.currentTime - startedAt,
  );
  raf = requestAnimationFrame(tick);
}
function playFrom(at: number) {
  if (!audioCtx || !decoded) return;
  source?.stop();
  source = audioCtx.createBufferSource();
  source.buffer = decoded;
  source.connect(audioCtx.destination);
  source.onended = () => {
    if (progress.value >= duration.value - 0.05) {
      playing.value = false;
      progress.value = 0;
      offset = 0;
    }
  };
  offset = at;
  startedAt = audioCtx.currentTime;
  playing.value = true;
  source.start(0, at);
  cancelAnimationFrame(raf);
  tick();
}
async function preview() {
  if (playing.value) {
    offset = progress.value;
    source?.stop();
    playing.value = false;
    cancelAnimationFrame(raf);
    return;
  }
  try {
    audioCtx ??= new AudioContext();
    await audioCtx.resume();
    if (!decoded) {
      const buf = await file.value!.arrayBuffer();
      decoded = await audioCtx.decodeAudioData(buf);
      duration.value = decoded.duration;
    }
    playFrom(progress.value >= duration.value - 0.05 ? 0 : progress.value);
  } catch {
    playing.value = false;
    home.toast("试听失败，但录音已保存好，可以直接保存");
  }
}
function seek(e: Event) {
  const v = Number((e.target as HTMLInputElement).value);
  progress.value = v;
  if (playing.value) playFrom(v);
  else offset = v;
}
const fmt = (s: number) =>
  Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
let recorder: MediaRecorder | undefined,
  timeout = 0,
  disposed = false;
function stop() {
  clearTimeout(timeout);
  recording.value = false;
  if (recorder?.state === "recording") recorder.stop();
  else recorder?.stream.getTracks().forEach((t) => t.stop());
}
async function start() {
  waiting.value = true;
  let stream: MediaStream | undefined;
  try {
    const mime = ["audio/mp4", "audio/webm", "audio/ogg"].find((m) =>
      MediaRecorder.isTypeSupported(m),
    );
    if (!mime) throw Error();
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (disposed) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    recorder = new MediaRecorder(stream, { mimeType: mime });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = () => {
      stream?.getTracks().forEach((t) => t.stop());
      if (disposed) return;
      URL.revokeObjectURL(url.value);
      const clip = new File(chunks, "voice." + mime.split("/")[1], {
        type: recorder?.mimeType || mime,
      });
      url.value = URL.createObjectURL(clip);
      decoded = undefined;
      progress.value = 0;
      duration.value = 0;
      offset = 0;
      file.value = clip;
    };
    recorder.start(250);
    recording.value = true;
    file.value = undefined;
    timeout = window.setTimeout(stop, 60000);
  } catch {
    stream?.getTracks().forEach((t) => t.stop());
    home.toast("请允许麦克风权限并使用支持录音的浏览器");
  } finally {
    waiting.value = false;
  }
}
onUnmounted(() => {
  disposed = true;
  stop();
  URL.revokeObjectURL(url.value);
});
</script>
<template>
  <button :disabled="waiting" @click="recording ? stop() : start()">
    {{
      recording ? "● 停止录音" : url ? "重新录音" : "录一段声音 · 最长 60 秒"
    }}
  </button>
  <template v-if="url && !recording">
    <p class="preview-label">录好了，先听听看</p>
    <button @click="preview">{{ playing ? "■ 暂停" : "▶ 试听录音" }}</button>
    <div class="seek-row">
      <span>{{ fmt(progress) }}</span>
      <input
        type="range"
        min="0"
        :max="duration || 0"
        step="0.05"
        :value="progress"
        @input="seek"
        aria-label="试听进度"
      />
      <span>{{ fmt(duration) }}</span>
    </div>
  </template>
</template>

<style scoped>
.seek-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  font-size: 12px;
  color: #8a6a4a;
}
.seek-row input {
  flex: 1;
  accent-color: #c85a32;
}
</style>
