<script setup lang="ts">
import { onUnmounted, ref } from "vue";
import { fixDuration, useHome } from "./store";
const file = defineModel<File>();
const home = useHome(),
  url = ref(""),
  recording = ref(false),
  waiting = ref(false);
let recorder: MediaRecorder | undefined,
  timeout = 0,
  disposed = false;
function stop() {
  if (recorder?.state === "recording") recorder.stop();
  recorder?.stream.getTracks().forEach((t) => t.stop());
  clearTimeout(timeout);
  recording.value = false;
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
      if (disposed) return;
      URL.revokeObjectURL(url.value);
      const clip = new File(chunks, "voice." + mime.split("/")[1], {
        type: mime,
      });
      url.value = URL.createObjectURL(clip);
      file.value = clip;
    };
    recorder.start();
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
    <audio
      :src="url"
      controls
      playsinline
      preload="metadata"
      style="width: 100%"
      @loadedmetadata="fixDuration"
    />
  </template>
</template>
