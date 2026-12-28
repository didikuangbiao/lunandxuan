<script setup lang="ts">
import love from "./art/love.png";
import date from "./art/date.png";
import diary from "./art/book.png";
import question from "./art/ask.png";
import mail from "./art/mail.png";
import patch from "./art/patch.png";
import sun from "./art/sun.png";
import camera from "./art/camera.png";
import gear from "./art/settings.png";

const pictures: Record<string, string> = {
  爱心: love,
  日历: date,
  双人日记: diary,
  问答: question,
  信件: mail,
  和好卡: patch,
  心情天气: sun,
  天气0: sun,
  照片: camera,
  设置: gear,
  纪念卡: diary,
  留下这一刻: camera,
  写封信: mail,
  信件预览: mail,
  慢递信箱: mail,
  已封存: mail,
  问一问: question,
  和好回应: patch,
  一个抱抱: love,
  保存图片: camera,
};
const cloud = "M6 16 C-1 15 1 8 6 9 C8 2 17 3 17 9 C24 8 24 16 18 16 Z";
const lines: Record<string, string> = {
  相机: "M3 8 Q3 6 6 6 L8 6 L10 3 L15 3 L17 6 L19 6 Q21 6 21 9 L21 18 Q21 20 18 20 L6 20 Q3 20 3 17 Z M12 9 Q15 9 15 12 Q15 15 12 15 Q9 15 9 12 Q9 9 12 9Z M18 9h1",
  爱心轮廓: "M12 20 C6 16 3 12.5 3 9 Q3 5 6.5 5 Q10 5 12 8 Q14 5 17.5 5 Q21 5 21 9 C21 12.5 18 16 12 20Z",
  美术馆: "M3 5L21 4V20H3Z M4 17L10 10L14 14L17 11L21 16 M16 8h1",
  天气1: cloud + " M15 3 Q21 2 21 8 M21 3 L23 1",
  天气2: cloud,
  天气3: cloud + " M7 19 L6 21 M12 18 L10 22 M17 19 L16 21",
  天气4: cloud + " M11 13 L9 18 14 17 12 22",
  天气5: "M2 18 C1 1 22 0 22 18 M5 18 C5 5 19 5 19 18 M9 18 C9 10 15 11 15 18",
  天气6:
    "M14 3 C3 1 0 19 12 21 Q19 22 22 14 C14 17 9 9 14 3Z M19 3 L19 9 M16 6 L22 6",
  收藏: "M12 2 Q14 6 15 8 L22 9 17 14 18 21 12 18 5 21 7 14 2 9 9 8Z",
  关闭: "M5 5 Q11 10 19 19 M19 4 Q13 11 5 19",
  返回: "M15 4 L7 12 Q10 16 15 20",
  前进: "M8 4 Q13 8 16 12 L8 20",
  补记: "M3 21 L5 15 17 3 Q19 1 22 6 L10 19 Z M5 15 L10 19 M15 6 L19 9 M13 21 L22 21",
  下载: "M12 3 L12 15 M7 10 L12 16 17 10 M3 15 L3 21 21 20 21 15",
  发送: "M2 9 L22 3 16 22 10 14 Z M10 14 L21 4 M10 14 L9 20 13 17",
  随机: "M3 7 Q8 6 12 13 T21 18 M16 14 L21 18 17 22 M3 18 Q9 18 12 11 T21 6 M17 2 L21 6 17 10",
  保密: "M5 10 L19 9 20 21 4 21 Z M8 9 Q6 2 12 2 Q18 2 16 9 M12 14 L12 17",
  信封: "M3 6 Q3 5 5 5 L19 5 Q21 5 21 7 L21 18 Q21 20 19 20 L5 20 Q3 20 3 18 Z M3 7 L12 14 L21 7 M12 14 L12 17",
  拳头: "M7 11 L7 6 Q7 4 9 4 Q11 4 11 6 L11 5 Q11 3 13 3 Q15 3 15 5 L15 6 Q15 4 17 4 Q19 4 19 7 L19 14 Q19 20 13 20 Q7 20 7 14 Z M7 11 Q4 10 4 13 Q4 16 7 15 M11 8 L11 11 M15 8 L15 11",
  书: "M12 6 Q9 4 4 4 L4 19 Q9 19 12 21 Q15 19 20 19 L20 4 Q15 4 12 6 Z M12 6 L12 21",
  星星: "M12 3 Q13.5 8 15 9.5 L20.5 10 16.5 14 17.5 20 12 17 6.5 20 7.5 14 3.5 10 9 9.5Z",
  麦克风: "M9 3 Q12 2 15 4 L15 12 Q15 15 12 15 Q9 15 9 12 Z M5 11 Q5 18 12 18 Q19 18 19 11 M12 18 L12 21 M8 21 L16 21",
  花: "M12 21 L12 13 M12 16 Q7 16 6 12 Q11 12 12 16 M12 10 Q9 8 9.5 5 Q12 3 12 6 Q12 3 14.5 5 Q15 8 12 10 Q15 8 17 10 Q16 13 12 11 Q8 13 7 10 Q9 8 12 10",
  月亮: "M20 15 Q13 20 7.5 16 Q2 12 4 5 Q5 2 8 2 Q5 8 9 12.5 Q13 17 20 15Z M18 4 l.5 2 M17 5 h2",
  猫: "M5 10 L4 4 L9 7 Q12 6 15 7 L20 4 L19 10 Q21 14 18 18 Q12 22 6 18 Q3 14 5 10Z M9 13h.5 M15 13h.5 M11 16 Q12 17 13 16",
  指尖: "M7 21 L7 12 Q7 9 9 9 L9 5 Q9 3 11 3 Q13 3 13 6 L13 9 Q16 7 17 10 L18 15 Q18 21 12 21Z M19 3 l.6 1.8 M21 6 h-2",
  全屏: "M4 9 L4 4 L9 4 M15 4 L20 4 L20 9 M20 15 L20 20 L15 20 M9 20 L4 20 L4 15",
  去年: "M3 9 Q5 3 12 3 C24 3 24 21 12 21 Q5 21 4 16 M3 4 L3 10 9 9 M12 7 L12 13 16 15",
};
defineProps<{ name: string; filled?: boolean }>();
</script>
<template>
  <span
    v-if="pictures[name]"
    class="sketch pigment"
    :style="{ backgroundImage: 'url(' + pictures[name] + ')' }"
    aria-hidden="true"
  ></span>
  <svg
    v-else
    class="sketch"
    :class="{ sky: name.startsWith('天气') }"
    viewBox="0 0 24 24"
    stroke="currentColor"
    stroke-width="1.9"
    stroke-linecap="round"
    stroke-linejoin="round"
    :fill="filled ? '#ffcc62' : 'none'"
    aria-hidden="true"
  >
    <path :d="lines[name]" />
    <path
      :d="lines[name]"
      transform="translate(.6 -.6)"
      opacity=".28"
      stroke-width="1.25"
      fill="none"
    />
  </svg>
</template>
<style scoped>
.sketch {
  width: 1.3em;
  height: 1.3em;
  display: inline-block;
  vertical-align: middle;
  flex: none;
}
.pigment {
  background: center/contain no-repeat;
  mix-blend-mode: multiply;
  filter: brightness(1.1);
}
.sky {
  color: #577577;
  fill: #fff2c6;
  transform: rotate(-5deg);
}
</style>
