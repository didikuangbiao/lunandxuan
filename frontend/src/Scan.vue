<script setup lang="ts">
import { ref, onMounted, onUnmounted } from "vue";
const emit = defineEmits<{ found: [string] }>();
const video = ref<HTMLVideoElement>(),
  error = ref("");
let stream: MediaStream | undefined,
  timer = 0,
  disposed = false;
function stop() {
  disposed = true;
  clearTimeout(timer);
  stream?.getTracks().forEach((t) => t.stop());
}
onUnmounted(stop);
onMounted(async () => {
  try {
    const { default: decode } = await import("jsqr");
    if (disposed) return;
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment" },
      audio: false,
    });
    if (disposed || !video.value) {
      stop();
      return;
    }
    const v = video.value;
    v.srcObject = stream;
    await v.play();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    function frame() {
      if (disposed) return;
      if (v.videoWidth) {
        canvas.width = Math.min(640, v.videoWidth);
        canvas.height = Math.round(
          (canvas.width * v.videoHeight) / v.videoWidth,
        );
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        const qr = decode(
          ctx.getImageData(0, 0, canvas.width, canvas.height).data,
          canvas.width,
          canvas.height,
        );
        if (qr && /^day-login:[A-Za-z0-9_-]{32}$/.test(qr.data)) {
          stop();
          emit("found", qr.data.slice(10));
          return;
        }
      }
      timer = window.setTimeout(frame, 180);
    }
    frame();
  } catch {
    stop();
    error.value = "相机不可用，请授权摄像头，或在新设备用密码登录。";
  }
});
</script>
<template>
  <p v-if="error">{{ error }}</p>
  <video
    v-else
    ref="video"
    muted
    playsinline
    style="width: 100%; max-height: 40vh; border-radius: 18px"
  />
</template>
