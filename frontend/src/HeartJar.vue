<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
const props = defineProps<{ count: number }>();
const canvas = ref<HTMLCanvasElement>();
type H = { x: number; y: number; vx: number; vy: number; r: number; rot: number; vr: number; c: string };
let hearts: H[] = [];
let raf = 0;
const W = 220, Hh = 260;
const COLORS = ["#e05a4e", "#ef7d6b", "#d94f5c", "#f29a8a", "#e86a7a"];
function spawn(fromTop = false) {
  hearts.push({
    x: W / 2 + (Math.random() - 0.5) * 70,
    y: fromTop ? 18 : 40 + Math.random() * 60,
    vx: (Math.random() - 0.5) * 1.6,
    vy: fromTop ? 1 : 0,
    r: 13 + Math.random() * 4,
    rot: (Math.random() - 0.5) * 0.7,
    vr: (Math.random() - 0.5) * 0.05,
    c: COLORS[hearts.length % COLORS.length],
  });
}
function sync(n: number) {
  const target = Math.min(60, n);
  while (hearts.length < target) spawn(hearts.length > 0);
  hearts.length = target;
}
watch(() => props.count, (n, old) => {
  if (n > (old ?? 0)) { spawn(true); sync(n); }
  else sync(n);
});
function heartPath(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath();
  ctx.moveTo(0, r * 0.85);
  ctx.bezierCurveTo(-r * 1.25, r * 0.1, -r * 0.95, -r * 0.95, -r * 0.42, -r * 0.95);
  ctx.bezierCurveTo(-r * 0.12, -r * 0.95, 0, -r * 0.62, 0, -r * 0.42);
  ctx.bezierCurveTo(0, -r * 0.62, r * 0.12, -r * 0.95, r * 0.42, -r * 0.95);
  ctx.bezierCurveTo(r * 0.95, -r * 0.95, r * 1.25, r * 0.1, 0, r * 0.85);
  ctx.closePath();
}
function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number | number[]) {
  if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, r as any);
  else ctx.rect(x, y, w, h);
}
function frame() {
  if (document.hidden) return;
  const cv = canvas.value;
  if (!cv) return;
  const ctx = cv.getContext("2d")!;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = Hh * dpr; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, Hh);
  // jar interior bounds
  const left = 28, right = W - 28, floor = Hh - 22, neck = 34;
  for (const h of hearts) {
    h.vy += 0.32;
    h.x += h.vx; h.y += h.vy; h.rot += h.vr;
    h.vx *= 0.995; h.vy *= 0.999; h.vr *= 0.92; h.rot += (0 - h.rot) * 0.012;
    const wl = h.y < neck + 30 ? W / 2 - 34 : left;
    const wr = h.y < neck + 30 ? W / 2 + 34 : right;
    if (h.x - h.r < wl) { h.x = wl + h.r; h.vx = Math.abs(h.vx) * 0.55; h.vr += 0.02; }
    if (h.x + h.r > wr) { h.x = wr - h.r; h.vx = -Math.abs(h.vx) * 0.55; h.vr -= 0.02; }
    if (h.y + h.r > floor) {
      h.y = floor - h.r;
      h.vy = -Math.abs(h.vy) * 0.42;
      if (Math.abs(h.vy) < 0.8) h.vy = 0;
      h.vx *= 0.86; h.vr *= 0.7;
    }
  }
  for (let i = 0; i < hearts.length; i++)
    for (let j = i + 1; j < hearts.length; j++) {
      const a = hearts[i], b = hearts[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy), min = (a.r + b.r) * 0.92;
      if (d > 0 && d < min) {
        const push = ((min - d) / d) * 0.5;
        a.x -= dx * push; a.y -= dy * push;
        b.x += dx * push; b.y += dy * push;
        const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
        const imp = (rvx * dx + rvy * dy) / (d * d) * 0.6;
        a.vx += imp * dx; a.vy += imp * dy;
        b.vx -= imp * dx; b.vy -= imp * dy;
      }
    }
  // glass back tint
  ctx.beginPath();
  rr(ctx,left - 8, neck, right - left + 16, floor - neck + 14, [18, 18, 44, 44]);
  ctx.fillStyle = "rgba(255,240,230,0.35)";
  ctx.fill();
  for (const h of hearts) {
    ctx.save();
    ctx.translate(h.x, h.y);
    ctx.rotate(h.rot);
    heartPath(ctx, h.r);
    const g = ctx.createRadialGradient(-h.r*0.35, -h.r*0.45, h.r*0.2, 0, 0, h.r*1.5);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.25, h.c);
    g.addColorStop(1, "#8e2432");
    ctx.fillStyle = g;
    ctx.shadowColor = "rgba(160,60,40,0.35)";
    ctx.shadowBlur = 4; ctx.shadowOffsetY = 2;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.ellipse(-h.r * 0.38, -h.r * 0.42, h.r * 0.3, h.r * 0.18, -0.6, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.fill();
    ctx.restore();
  }
  // glass front: rim, walls, highlight
  ctx.beginPath();
  rr(ctx,left - 8, neck, right - left + 16, floor - neck + 14, [18, 18, 44, 44]);
  ctx.strokeStyle = "rgba(190,140,100,0.85)";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(W / 2, floor + 12, (right - left) / 2 + 8, 12, 0, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(140,80,50,0.18)";
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(W / 2, 24, 44, 11, 0, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,250,244,0.65)";
  ctx.fill();
  ctx.strokeStyle = "rgba(190,140,100,0.9)";
  ctx.stroke();
  ctx.beginPath();
  rr(ctx,W / 2 - 42, 12, 84, 26, 10);
  ctx.fillStyle = "rgba(255,248,240,0.5)";
  ctx.fill();
  ctx.strokeStyle = "rgba(190,140,100,0.9)";
  ctx.stroke();
  const grad = ctx.createLinearGradient(left, 0, left + 46, 0);
  grad.addColorStop(0, "rgba(255,255,255,0)");
  grad.addColorStop(0.45, "rgba(255,255,255,0.5)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  rr(ctx,left + 6, neck + 14, 34, floor - neck - 30, 17);
  ctx.fill();
  raf = requestAnimationFrame(frame);
}
function onVis() {
  if (document.hidden) cancelAnimationFrame(raf);
  else { cancelAnimationFrame(raf); frame(); }
}
onMounted(() => { sync(props.count); frame(); document.addEventListener("visibilitychange", onVis); });
onUnmounted(() => { cancelAnimationFrame(raf); document.removeEventListener("visibilitychange", onVis); });
</script>
<template>
  <canvas ref="canvas" class="heart-jar" :style="{ width: W + 'px', height: Hh + 'px' }"></canvas>
</template>
<style scoped>
.heart-jar { display: block; margin: 6px auto; }
</style>
