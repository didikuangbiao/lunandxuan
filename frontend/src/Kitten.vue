<script setup lang="ts">
defineProps<{ outfit: number; asleep: boolean; action?: string }>();
</script>
<template>
  <svg
    viewBox="0 0 160 132"
    aria-label="小橘猫"
    :class="{ play: action === '陪玩', pet: action === '抚摸' }"
  >
    <g
      stroke="#925831"
      stroke-width="3"
      stroke-linejoin="round"
      fill="#efab63"
      stroke-linecap="round"
    >
      <path d="M89 113 Q146 116 133 78 C129 61 153 61 150 92 Q149 130 88 125" />
      <ellipse cx="81" cy="93" rx="40" ry="33" />
      <path
        d="M55 120 Q57 78 82 90 Q105 92 104 121"
        stroke="none"
        fill="#ffebcd"
      />
      <path
        d="M30 48 L32 8 Q40 4 61 23 Q80 18 94 23 Q106 11 121 7 L125 47 Q137 90 78 89 Q19 88 30 48"
      />
      <path
        d="M40 22L52 29L39 37 M113 22L102 29L115 37"
        stroke="none"
        fill="#ec8b80"
      />
      <path
        d="M68 25l2 9m9-10v12m10-11-2 9"
        stroke-width="6"
        stroke="#c97a3b"
      />
      <path
        v-if="asleep || action"
        d="M49 54q7 7 14 0m29 0q7 7 14 0"
        fill="none"
      />
      <g v-else fill="#593322">
        <circle cx="56" cy="53" r="3" />
        <circle cx="100" cy="53" r="3" />
      </g>
      <path d="M75 60h6l-3 3z M70 65q4 7 8 0q4 7 8 0" fill="#a85a42" />
      <path d="M38 65l-16-3m17 9-15 3m94-9 16-3m-17 9 15 3" />
      <ellipse
        v-for="x in [62, 98]"
        :key="x"
        :cx="x"
        cy="119"
        rx="13"
        ry="7"
        fill="#ffefd5"
      />
      <path
        v-if="outfit"
        d="M53 85q28 8 53 0l-25 21z"
        :fill="['', '#dd6266', '#5e988b', '#8493c5'][outfit]"
      />
      <path v-if="action === '喂食'" d="M18 110h48l-6 16H24z" fill="#80aca1" />
    </g>
  </svg>
</template>
<style scoped>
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
