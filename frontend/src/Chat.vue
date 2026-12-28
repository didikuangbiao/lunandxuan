<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from "vue";
import { useHome } from "./store";
import { chatReserve, keyboardOpen } from "./viewport";
const home = useHome();
const s = home.state!;
const peer = s.users.find((u: any) => u.id !== s.me);
const meName = s.users.find((u: any) => u.id === s.me)?.name || "我";
type Msg = { id: number; uid: number; kind: string; body: string; created: number };
const msgs = ref<Msg[]>([]);
const preview = ref(0);
const text = ref("");
const showEmoji = ref(false);
const showPlus = ref(false);
const voiceMode = ref(false);
const box = ref<HTMLElement>();
const stickers = ["bear-happy","bear-hug","bear-kiss","bear-dance","bunny-happy","bunny-hug","bunny-kiss","bunny-dance","bear-heart","bunny-heart","bear-thumb","bunny-thumb"];
const stickerUrl = (n: string) => new URL(`./art/characters/${n}.png`, import.meta.url).href;
let timer = 0;
function nearBottom() {
  const el = box.value;
  return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120;
}
async function load() {
  const after = msgs.value.length ? msgs.value[msgs.value.length - 1].id : 0;
  const follow = nearBottom();
  const r = await fetch(`/api/chat?after=${after}`, { credentials: "include" });
  if (!r.ok) return;
  const list = await r.json();
  if (list.length) {
    msgs.value.push(...list);
    localStorage.setItem("chat-read", String(msgs.value[msgs.value.length-1].id));
    if (follow) scroll(); // reading history: do not yank to the bottom
  }
}
function scroll() { nextTick(() => box.value && (box.value.scrollTop = box.value.scrollHeight)); }

// --- Visible-area management (iOS keyboard) ---
// The chat container is sized to the visual viewport, so the input bar
// sits directly above the keyboard with no leftover navigation reserve.
// Keyboard state is derived from visual-viewport shrink against the
// largest height seen, not from focus (external keyboards and the
// sticker panel keep focus without opening a software keyboard).
const root = ref<HTMLElement>();
const reserve = ref(0); // measured nav occupation, 0 while keyboard open
let maxVvHeight = 0;
let raf = 0;
let savedScrollY = 0;
function navTop() {
  const nav = document.querySelector("body > nav");
  return nav ? nav.getBoundingClientRect().top : null;
}
function applyViewport() {
  raf = 0;
  const el = root.value;
  if (!el) return;
  const vv = window.visualViewport;
  if (!vv) { // fallback: CSS 100dvh + measured reserve
    reserve.value = chatReserve(0, 0, window.innerHeight, navTop());
    el.style.removeProperty("height");
    el.style.removeProperty("top");
    document.body.classList.remove("chat-kb");
    return;
  }
  maxVvHeight = Math.max(maxVvHeight, vv.height);
  const open = keyboardOpen(maxVvHeight, vv.height);
  el.style.height = vv.height + "px";
  el.style.top = vv.offsetTop + "px";
  document.body.classList.toggle("chat-kb", open);
  reserve.value = chatReserve(maxVvHeight, vv.height, window.innerHeight, navTop());
  if (open && nearBottom()) scroll();
}
function scheduleViewport() {
  if (!raf) raf = requestAnimationFrame(applyViewport);
}
function onVisible() {
  if (document.visibilityState === "visible") scheduleViewport();
}
function onOrient() {
  maxVvHeight = 0; // re-baseline after rotation
  scheduleViewport();
}
async function send(kind = "text", body = text.value, file?: File) {
  const fd = new FormData(); fd.append("kind", kind); fd.append("body", body);
  if (file) fd.append("file", file);
  const r = await fetch("/api/chat", { method: "POST", credentials: "include", headers: { "X-Home": "1" }, body: fd });
  if (r.ok) { text.value = ""; showEmoji.value = showPlus.value = false; await load(); }
}
function onFile(e: Event) { const f = (e.target as HTMLInputElement).files?.[0]; if (f) send("image", "", f); }
let rec: MediaRecorder | null = null; const chunks: Blob[] = [];
async function toggleRec() {
  if (rec) { rec.stop(); rec = null; return; }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  rec = new MediaRecorder(stream); chunks.length = 0;
  rec.ondataavailable = (e) => chunks.push(e.data);
  rec.onstop = () => { stream.getTracks().forEach(t => t.stop()); send("voice", "", new File(chunks, "v", { type: rec?.mimeType || "audio/mp4" })); };
  rec.start();
}
async function playVoice(id: number) {
  const r = await fetch(`/api/chat/${id}/media`, { credentials: "include" });
  const buf = await r.arrayBuffer();
  const ctx = new AudioContext();
  const audio = await ctx.decodeAudioData(buf);
  const src = ctx.createBufferSource(); src.buffer = audio; src.connect(ctx.destination); src.start();
}
const fmt = (t: number) => new Date(t * 1000).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const gap = (i: number) => i === 0 || msgs.value[i].created - msgs.value[i-1].created > 300;
onMounted(() => {
  load();
  timer = window.setInterval(load, 3000);
  savedScrollY = window.scrollY;
  nextTick(applyViewport);
  window.visualViewport?.addEventListener("resize", scheduleViewport);
  window.visualViewport?.addEventListener("scroll", scheduleViewport);
  window.addEventListener("resize", scheduleViewport);
  window.addEventListener("orientationchange", onOrient);
  document.addEventListener("visibilitychange", onVisible);
});
onUnmounted(() => {
  clearInterval(timer);
  if (raf) cancelAnimationFrame(raf);
  window.visualViewport?.removeEventListener("resize", scheduleViewport);
  window.visualViewport?.removeEventListener("scroll", scheduleViewport);
  window.removeEventListener("resize", scheduleViewport);
  window.removeEventListener("orientationchange", onOrient);
  document.removeEventListener("visibilitychange", onVisible);
  document.body.classList.remove("chat-kb");
  window.scrollTo(0, savedScrollY);
});
defineEmits(["exit"]);
</script>
<template>
  <div ref="root" class="chat" :style="{ '--chat-reserve': reserve + 'px' }">
    <header><button @click="$emit('exit')">‹</button><div><b>{{ peer?.name }}</b><small>{{ home.state?.users ? "我们的聊天" : "" }}</small></div><span></span></header>
    <div ref="box" class="msgs">
      <template v-for="(m, i) in msgs" :key="m.id">
        <p v-if="gap(i)" class="time">{{ fmt(m.created) }}</p>
        <div class="row" :class="{ mine: m.uid === s.me }">
          <img class="avatar" :src="stickerUrl(m.uid === 1 ? 'bear-idle' : 'bunny-idle')" alt="" />
          <div class="bubble" :class="{ sticker: m.kind === 'sticker', media: m.kind === 'image' }">
            <img v-if="m.kind === 'sticker'" :src="stickerUrl(m.body)" alt="贴纸" />
            <img v-else-if="m.kind === 'image'" :src="`/api/chat/${m.id}/media`" alt="图片" loading="lazy" @click="preview = m.id" />
            <button v-else-if="m.kind === 'voice'" class="voice-btn" @click="playVoice(m.id)">▶ 语音</button>
            <span v-else>{{ m.body }}</span>
          </div>
        </div>
      <Teleport to="body"><div v-if="preview" class="chat-preview" @click="preview = 0"><img :src="`/api/chat/${preview}/media`" alt="大图" /></div></Teleport>
</template>
    </div>
    <div v-if="showEmoji" class="panel stickers">
      <button v-for="n in stickers" :key="n" @click="send('sticker', n)"><img :src="stickerUrl(n)" alt="" /></button>
    </div>
    <div v-if="showPlus" class="panel plus">
      <label><img class="chat-icon" src="./art/crayon/review.png" alt="" /> 图片<input type="file" accept="image/*" hidden @change="onFile" /></label>
      <button @click="send('text', '❤️')">❤️ 爱心</button>
    </div>
    <footer>
      <button @click="voiceMode = !voiceMode"><img class="chat-icon" src="./art/crayon/chat-mic.png" alt="语音" /></button>
      <button v-if="voiceMode" class="hold" @click="toggleRec">{{ rec ? "松开发送" : "按住说话" }}</button>
      <input v-else v-model="text" placeholder="发消息" @keyup.enter="send()" />
      <button @click="showEmoji = !showEmoji; showPlus = false"><img class="chat-icon" src="./art/crayon/chat-emoji.png" alt="表情" /></button>
      <button v-if="!text" @click="showPlus = !showPlus; showEmoji = false"><img class="chat-icon" src="./art/crayon/chat-plus.png" alt="更多" /></button>
      <button v-else class="send" @click="send()">发送</button>
    </footer>
  </div>
</template>
<style scoped>
.chat{position:fixed;inset:0;z-index:40;height:100dvh;padding-bottom:0;box-sizing:border-box;background:#fcf0dd;display:flex;flex-direction:column;color:#6b4f3a}
header{flex:none;display:flex;align-items:center;gap:12px;padding:calc(12px + env(safe-area-inset-top)) 20px 12px;background:rgba(255,250,242,.72);backdrop-filter:blur(20px) saturate(1.6);-webkit-backdrop-filter:blur(20px) saturate(1.6);border-bottom:1px solid rgba(140,90,40,.08)}
header button{font-size:28px;background:none;border:0;color:#8a6a4f}header div{flex:1;text-align:center;display:grid}header b{color:#6b4f3a;font-weight:800;font-size:17px}header small{color:#a98a6d;font-size:11px}
.msgs{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:16px 20px;scrollbar-width:none}.msgs::-webkit-scrollbar{display:none}
.time{text-align:center;color:#b39a7d;font-size:11px;margin:16px 0}
.row{display:flex;gap:10px;margin:12px 0;align-items:flex-start}.row.mine{flex-direction:row-reverse}
.avatar{width:42px;height:42px;border-radius:50%;object-fit:cover;background:#fffaf2;box-shadow:0 4px 12px rgba(140,90,40,.14)}
.bubble{background:#fffaf2;color:#6b4f3a;border-radius:20px;padding:11px 15px;max-width:68%;font-size:15px;line-height:1.5;word-break:break-word;box-shadow:0 6px 18px rgba(140,90,40,.10)}
.mine .bubble{background:linear-gradient(135deg,#f6c9b8,#eeb39e);color:#7a3b2e;border-bottom-right-radius:6px}
.row:not(.mine) .bubble{border-bottom-left-radius:6px}
.bubble.sticker,.bubble.media{background:none!important;padding:0;box-shadow:none}.bubble img{max-width:150px;border-radius:16px;display:block}
.panel{flex:none;background:rgba(255,250,242,.85);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border-top:1px solid rgba(140,90,40,.08);padding:16px 20px}
.stickers{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}.stickers button{background:none;border:0}.stickers img{width:64px;height:64px;object-fit:contain}
.plus{display:flex;gap:16px}.plus label,.plus button{background:#fffaf2;border:0;border-radius:20px;padding:16px 20px;font-size:14px;color:#6b4f3a;font-weight:600;box-shadow:0 6px 18px rgba(140,90,40,.10)}
footer{flex:none;display:flex;gap:10px;align-items:center;padding:10px 16px calc(10px + var(--chat-reserve, 0px));background:rgba(255,250,242,.72);backdrop-filter:blur(24px) saturate(1.6);-webkit-backdrop-filter:blur(24px) saturate(1.6);border-top:1px solid rgba(140,90,40,.08)}
footer button{background:none;border:0;font-size:23px;color:#8a6a4f}
footer input{flex:1;min-width:0;border:0;border-radius:999px;padding:12px 16px;font-size:16px;background:#fffaf2;color:#6b4f3a;box-shadow:inset 0 0 0 1px rgba(140,90,40,.10);outline:none}
.hold{flex:1;background:#fffaf2!important;border-radius:999px;padding:12px;font-size:15px!important;font-weight:700;color:#6b4f3a!important;box-shadow:inset 0 0 0 1px rgba(140,90,40,.10)}
.send{background:#b94f40!important;color:#fff;border-radius:999px;padding:10px 20px;font-size:15px!important;font-weight:800;box-shadow:0 6px 16px rgba(185,79,64,.35)}
.chat-icon{width:30px;height:30px;object-fit:contain}
.chat{background:#f7e8cf!important}
.bubble.me{background:#e88a6d!important;color:#fff!important}
.bubble.me *{color:#fff!important}
.bubble.peer{background:#fffdf8!important;color:#4a3423!important;border:1px solid #e8d5b8}
.chat-preview{position:fixed;inset:0;z-index:200;background:#000e;display:grid;place-items:center}.chat-preview img{max-width:100%;max-height:100%;object-fit:contain}
.voice-btn{background:none;border:0;font-size:16px;color:inherit;padding:4px 8px}
</style>
