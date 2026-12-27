<script setup lang="ts">
defineProps<{ bear: boolean; asleep: boolean }>();
</script>
<template>
  <svg viewBox="0 0 150 170" :aria-label="bear ? '小熊' : '小兔'">
    <g
      stroke-width="2"
      stroke-linejoin="round"
      stroke-linecap="round"
      :stroke="bear ? '#925325' : '#c78560'"
      :fill="bear ? '#e89c50' : '#fff3dd'"
    >
      <g v-if="bear">
        <circle v-for="x in [39, 111]" :key="x" :cx="x" cy="52" r="19" />
        <circle
          v-for="x in [39, 111]"
          :key="x"
          :cx="x"
          cy="52"
          r="10"
          fill="#ac6030"
        />
      </g>
      <g v-else>
        <path d="M53 63C-9 24 32 -21 63 54M87 54C115 -24 159 23 97 63" />
        <path
          d="M52 49Q11 2 39 20L59 48M95 48Q142 -8 109 41Z"
          fill="#f0b6a3"
          stroke="none"
        />
      </g>
      <path
        d="M32 170Q34 100 75 101Q116 100 118 170"
        :fill="asleep ? (bear ? '#74a6aa' : '#e7a2a0') : undefined"
      />
      <path
        v-if="asleep"
        d="M44 124L58 148L75 132L92 148L106 124 M75 132V169"
        fill="#fff7db"
      />
      <ellipse cx="75" cy="86" rx="55" ry="46" />
      <path
        v-if="!bear"
        d="M101 48Q67 17 79 57L101 53Q139 71 126 33Z"
        fill="#ea7862"
      />
      <g stroke="#603625" stroke-width="3" fill="#603625">
        <path v-if="asleep" d="M44 85q7 8 14 0M92 85q7 8 14 0" fill="none" />
        <g v-else>
          <circle cx="51" cy="85" r="3" />
          <circle cx="99" cy="85" r="3" />
        </g>
        <ellipse
          v-for="x in [40, 110]"
          :key="x"
          :cx="x"
          cy="99"
          rx="10"
          ry="6"
          fill="#f78a74"
          opacity=".7"
          stroke="none"
        />
        <ellipse
          cx="75"
          cy="103"
          rx="17"
          ry="14"
          fill="#fff0cd"
          stroke="none"
        />
        <path
          d="M71 96h8l-4 3Z M75 99v4m-9 1q4 6 9-1q5 7 9 1"
          stroke-width="2"
        />
        <ellipse v-if="asleep" class="yawn" cx="75" cy="106" rx="5" ry="6" />
      </g>
    </g>
  </svg>
</template>
<style scoped>
svg {
  width: 100%;
  height: 159px;
  display: block;
}
.yawn {
  animation: yawn 1.1s both;
  transform-origin: 75px 106px;
}
@keyframes yawn {
  0%,
  100% {
    opacity: 0;
    transform: scale(0.1);
  }
  50% {
    opacity: 1;
    transform: scale(1);
  }
}
</style>
