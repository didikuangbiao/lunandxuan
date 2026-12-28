<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from "vue";
import { useHome } from "./store";
const home = useHome();
const s = home.state!;
const peer = s.users.find((u: any) => u.id !== s.me);
const meName = s.users.find((u: any) => u.id === s.me)?.name || "我";
type Msg = { id: number; uid: number; kind: string; body: string; created: number };
const msgs = ref<Msg[]>([]);
const text = ref("");
const showEmoji = ref(false);
const showPlus = ref(false);
const voiceMode = ref(false);
const box = ref<HTMLElement>();
const stickers = ["bear-happy","bear-hug","bear-kiss","bear-dance","bunny-happy","bunny-hug","bunny-kiss","bunny-dance","bear-heart","bunny-heart","bear-thumb","bunny-thumb"];
const stickerUrl = (n: string) => new URL(`./art/characters/${n}.png`, import.meta.url).href;
let timer = 0;
async function load() {
  const after = msgs.value.length ? msgs.value[msgs.value.length - 1].id : 0;
  const r = await fetch(`/api/chat?after=${after}`, { credentials: "include" });
  if (!r.ok) return;
  const list = await r.json();
  if (list.length) { msgs.value.push(...list); localStorage.setItem("chat-read", String(msgs.value[msgs.value.length-1].id)); scroll(); }
}
function scroll() { nextTick(() => box.value && (box.value.scrollTop = box.value.scrollHeight)); }
async function send(kind = "text", body = text.value, file?: File) {
  const fd = new FormData(); fd.append("kind", kind); fd.append("body", body);
  if (file) fd.append("file", file);
  const r = await fetch("/api/chat", { method: "POST", credentials: "include", body: fd });
  if (r.ok) { text.value = ""; showEmoji.value = showPlus.value = false; await load(); }
}
function onFile(e: Event) { const f = (e.target as HTMLInputElement).files?.[0]; if (f) send("image", "", f); }
let rec: MediaRecorder | null = null; const chunks: Blob[] = [];
async function toggleRec() {
  if (rec) { rec.stop(); rec = null; return; }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  rec = new MediaRecorder(stream); chunks.length = 0;
  rec.ondataavailable = (e) => chunks.push(e.data);
  rec.onstop = () => { stream.getTracks().forEach(t => t.stop()); send("voice", "", new File(chunks, "v.webm", { type: "audio/webm" })); };
  rec.start();
}
const fmt = (t: number) => new Date(t * 1000).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const gap = (i: number) => i === 0 || msgs.value[i].created - msgs.value[i-1].created > 300;
onMounted(() => { load(); timer = window.setInterval(load, 3000); });
onUnmounted(() => clearInterval(timer));
defineEmits(["exit"]);
</script>
<template>
  <div class="chat">
    <header><button @click="$emit('exit')">‹</button><div><b>{{ peer?.name }}</b><small>{{ home.state?.users ? "我们的聊天" : "" }}</small></div><span></span></header>
    <div ref="box" class="msgs">
      <template v-for="(m, i) in msgs" :key="m.id">
        <p v-if="gap(i)" class="time">{{ fmt(m.created) }}</p>
        <div class="row" :class="{ mine: m.uid === s.me }">
          <img class="avatar" :src="stickerUrl(m.uid === 1 ? 'bear-idle' : 'bunny-idle')" alt="" />
          <div class="bubble" :class="{ sticker: m.kind === 'sticker', media: m.kind === 'image' }">
            <img v-if="m.kind === 'sticker'" :src="stickerUrl(m.body)" alt="贴纸" />
            <img v-else-if="m.kind === 'image'" :src="`/api/chat/${m.id}/media`" alt="图片" />
            <audio v-else-if="m.kind === 'voice'" controls :src="`/api/chat/${m.id}/media`"></audio>
            <span v-else>{{ m.body }}</span>
          </div>
        </div>
      </template>
    </div>
    <div v-if="showEmoji" class="panel stickers">
      <button v-for="n in stickers" :key="n" @click="send('sticker', n)"><img :src="stickerUrl(n)" alt="" /></button>
    </div>
    <div v-if="showPlus" class="panel plus">
      <label>🖼 图片<input type="file" accept="image/*" hidden @change="onFile" /></label>
      <button @click="send('text', '❤️')">❤️ 爱心</button>
    </div>
    <footer>
      <button @click="voiceMode = !voiceMode">{{ voiceMode ? "⌨️" : "🎤" }}</button>
      <button v-if="voiceMode" class="hold" @click="toggleRec">{{ rec ? "松开发送" : "按住说话" }}</button>
      <input v-else v-model="text" placeholder="发消息" @keyup.enter="send()" />
      <button @click="showEmoji = !showEmoji; showPlus = false">😊</button>
      <button v-if="!text" @click="showPlus = !showPlus; showEmoji = false">＋</button>
      <button v-else class="send" @click="send()">发送</button>
    </footer>
  </div>
</template>
<style scoped>
.chat{position:fixed;inset:0;z-index:60;background:#ededed;display:flex;flex-direction:column}
header{display:flex;align-items:center;gap:12px;padding:calc(10px + env(safe-area-inset-top)) 16px 10px;background:#f7f7f7;border-bottom:1px solid #ddd}
header button{font-size:28px;background:none;border:0}header div{flex:1;text-align:center;display:grid}header small{color:#888;font-size:11px}
.msgs{flex:1;overflow-y:auto;padding:16px 12px}
.time{text-align:center;color:#999;font-size:11px;margin:14px 0}
.row{display:flex;gap:8px;margin:10px 0;align-items:flex-start}.row.mine{flex-direction:row-reverse}
.avatar{width:40px;height:40px;border-radius:6px;object-fit:cover;background:#fff}
.bubble{background:#fff;border-radius:6px;padding:10px 12px;max-width:68%;font-size:16px;line-height:1.45;word-break:break-word}
.mine .bubble{background:#95ec69}
.bubble.sticker,.bubble.media{background:none!important;padding:0}.bubble img{max-width:150px;border-radius:8px;display:block}
.panel{background:#f7f7f7;border-top:1px solid #ddd;padding:12px}
.stickers{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.stickers button{background:none;border:0}.stickers img{width:64px;height:64px;object-fit:contain}
.plus{display:flex;gap:20px}.plus label,.plus button{background:#fff;border:0;border-radius:12px;padding:16px;font-size:14px}
footer{display:flex;gap:8px;align-items:center;padding:8px 10px calc(8px + env(safe-area-inset-bottom));background:#f7f7f7;border-top:1px solid #ddd}
footer button{background:none;border:0;font-size:24px}
footer input{flex:1;border:0;border-radius:6px;padding:11px;font-size:16px;background:#fff}
.hold{flex:1;background:#fff!important;border-radius:6px;padding:11px;font-size:15px!important;font-weight:700}
.send{background:#07c160!important;color:#fff;border-radius:6px;padding:9px 16px;font-size:15px!important;font-weight:700}
</style>
