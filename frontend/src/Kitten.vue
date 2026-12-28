<script setup lang="ts">
defineProps<{ outfit: number; asleep: boolean; action?: string }>();
</script>
<template>
  <img class="kitten-art" src="./art/kitten.png" alt="小猫" />
</template>
<style scoped>
.kitten-art { width: 118px; filter: drop-shadow(0 6px 8px rgba(90,50,20,0.35)); }
svg {
  overflow: visible;
  filter: drop-shadow(0 4px 2px #75412e24);
  transform-origin: bottom;
}
.play {
  animation: hop 0.45s 3;
}
.pet {
  animation: nod 0.65s 2;
}
@keyframes hop {
  50% {
    transform: translateY(-12%);
  }
}
@keyframes nod {
  50% {
    transform: rotate(5deg);
  }
}
</style>
