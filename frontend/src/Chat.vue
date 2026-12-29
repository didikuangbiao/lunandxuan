<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from "vue";
import { useHome } from "./store";
import { captureAnchor, chatReserve, keyboardOpen, restoredScrollTop } from "./viewport";
import { ChatSync } from "./chatSync";
import { RecorderSession } from "./recorderSession";
const home = useHome();
const s = home.state!;
const peer = s.users.find((u: any) => u.id !== s.me);
const meName = s.users.find((u: any) => u.id === s.me)?.name || "我";
type Msg = { id: number; uid: number; kind: string; body: string; created: number };
const syncState = new ChatSync();
const msgs = ref<Msg[]>([]);
const preview = ref(0);
const hasMore = ref(false);
function publish(){ msgs.value=[...syncState.msgs]; hasMore.value=syncState.historyHasMore; }
const newBelow = ref(0);
const failed = ref<{kind:string;body:string;file?:File;id:string}[]>([]);
const recording = ref(false);
const cancelHint = ref(false);
const playingId = ref(0);
const text = ref("");
const showEmoji = ref(false);
const showPlus = ref(false);
const voiceMode = ref(false);
const box = ref<HTMLElement>();
const stickers = ["bear-happy","bear-hug","bear-kiss","bear-dance","bunny-happy","bunny-hug","bunny-kiss","bunny-dance","bear-heart","bunny-heart","bear-thumb","bunny-thumb"];
const stickerUrl = (n: string) => new URL(`./art/characters/${n}.png`, import.meta.url).href;
let timer = 0;
let loading = false;
let stopped = false;
let ctrl: AbortController | null = null; // in-flight list request
let initialized = false; // initial latest page loaded at least once
let readSent = 0; // highest id already submitted as read
function nearBottom() {
  const el = box.value;
  // No list element (unmounted / not rendered) is never "at bottom":
  // that used to let a delayed response mark unseen messages read
  // after the user had already left the chat.
  return !!el && el.scrollHeight - el.scrollTop - el.clientHeight < 120;
}
// Highest message id whose row actually intersects the visible list area.
function visibleMaxId() {
  const el = box.value;
  if (!el || !el.isConnected || !msgs.value.length) return 0;
  const view = el.getBoundingClientRect();
  // Floating back/capsule controls overlay the list top: a short row
  // sitting wholly behind one of them is not actually seen, even
  // though its rect intersects the list. Rows beside the controls or
  // extending below them still count.
  const controls = [...el.parentElement?.querySelectorAll<HTMLElement>(".chat-back,.capsule") || []]
    .map((c) => c.getBoundingClientRect());
  let max = 0;
  for (const row of el.querySelectorAll<HTMLElement>(".row[data-id]")) {
    const r = row.getBoundingClientRect();
    if (!(r.top < view.bottom && r.bottom > view.top)) continue;
    const hidden = controls.some((c) =>
      r.top >= c.top - 2 && r.bottom <= c.bottom + 2 &&
      Math.min(r.right, c.right) - Math.max(r.left, c.left) > r.width / 2);
    if (!hidden) max = Math.max(max, Number(row.dataset.id) || 0);
  }
  return max;
}
async function markRead() {
  if (stopped || document.hidden || !box.value || !msgs.value.length) return;
  // Submit only after rendering, from the real visible position, and
  // re-validate the component is still alive and foregrounded.
  await nextTick();
  await new Promise((r) => requestAnimationFrame(r));
  if (stopped || document.hidden) return;
  const last = syncState.readCap(visibleMaxId());
  if (!last || last <= readSent) return;
  const prev = readSent;
  readSent = last;
  syncState.readUpTo = Math.max(syncState.readUpTo, last);
  const ok = await fetch("/api/chat/read", { method:"PUT", credentials:"include",
    headers:{"X-Home":"1","Content-Type":"application/json"},
    body: JSON.stringify({ last_read: last }) }).then(r=>r.ok).catch(()=>false);
  if (!ok && readSent === last) readSent = prev; // allow a later retry
}
async function load(initial=false) {
  if (loading || stopped) return;
  // Until the initial latest page succeeds, every poll retries it.
  // Falling through to after=0 would walk from the oldest message and
  // lose history paging state.
  const first = initial || !initialized;
  loading = true;
  const c = new AbortController();
  ctrl = c;
  try {
    const url = first ? `/api/chat?limit=50` : `/api/chat?after=${syncState.syncCursor}&limit=50`;
    const r = await fetch(url, { credentials:"include", signal:c.signal });
    if (stopped) return;
    if (!r.ok) return;
    const data = await r.json();
    if (stopped) return;
    // Decide following from the position when the response lands, not
    // when it was sent: the user may have scrolled up to read history
    // while it was in flight.
    const follow = first || nearBottom();
    const fresh = first ? syncState.applyInitial(data.messages||[], !!data.has_more)
                        : syncState.applyIncremental(data.messages||[]);
    if (first) initialized = true;
    publish();
    const peerFresh = fresh.filter(m=>m.uid!==s.me).length;
    if (follow) { newBelow.value=0; await scroll(); if (!stopped) await markRead(); }
    else if (peerFresh) newBelow.value += peerFresh;
  } catch { /* poll retries; abort on unmount lands here too */ }
  finally { loading=false; if (ctrl===c) ctrl=null; }
}
async function loadOlder() {
  if (loading || stopped || !initialized || !syncState.historyHasMore || !msgs.value.length) return;
  loading = true;
  const c = new AbortController();
  ctrl = c;
  const el = box.value; const oldH = el?.scrollHeight||0, oldTop = el?.scrollTop||0;
  try {
    const r = await fetch(`/api/chat?before=${syncState.historyCursor}&limit=50`, {credentials:"include", signal:c.signal});
    if (stopped) return;
    if (!r.ok) return;
    const data = await r.json();
    if (stopped) return;
    syncState.applyHistory(data.messages||[], !!data.has_more);
    publish();
    await nextTick();
    if (!stopped && el) el.scrollTop = oldTop + (el.scrollHeight - oldH);
  } catch {} finally { loading=false; if (ctrl===c) ctrl=null; }
}
function onScroll() {
  const el=box.value; if(!el || stopped) return;
  if (el.scrollTop < 80) void loadOlder();
  if (nearBottom()) { newBelow.value=0; void markRead(); }
}
async function jumpLatest(){ newBelow.value=0; await scroll(); await markRead(); }
function scroll() {
  return nextTick(() => { if (!stopped && box.value) box.value.scrollTop = box.value.scrollHeight; });
}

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
  // Save stick-to-bottom / reading anchor BEFORE layout changes.
  const list = box.value;
  const anchor = list ? captureAnchor(list.scrollHeight, list.scrollTop, list.clientHeight) : null;
  const restore = () => nextTick(() => {
    if (list && anchor) list.scrollTop = restoredScrollTop(anchor, list.scrollHeight);
  });
  const vv = window.visualViewport;
  if (!vv) { // fallback: CSS 100dvh + measured reserve
    reserve.value = chatReserve(0, 0, window.innerHeight, navTop());
    el.style.removeProperty("height");
    el.style.removeProperty("top");
    document.body.classList.remove("chat-kb");
    restore();
    return;
  }
  maxVvHeight = Math.max(maxVvHeight, vv.height);
  const open = keyboardOpen(maxVvHeight, vv.height);
  el.style.height = vv.height + "px";
  el.style.top = vv.offsetTop + "px";
  document.body.classList.toggle("chat-kb", open);
  reserve.value = chatReserve(maxVvHeight, vv.height, window.innerHeight, navTop());
  restore();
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
type Snap={kind:string;body:string;file?:File;id:string};
async function deliver(snap:Snap):Promise<boolean>{
  const fd=new FormData(); fd.append("kind",snap.kind); fd.append("body",snap.body);
  fd.append("request_id",snap.id); if(snap.file) fd.append("file",snap.file);
  try{
    const r=await fetch("/api/chat",{method:"POST",credentials:"include",headers:{"X-Home":"1"},body:fd});
    if(!r.ok) throw Error();
    const msg=await r.json(); if(stopped) return true;
    syncState.applySent(msg); publish(); void scroll(); return true;
  }catch{ return false; }
}
async function send(kind="text", body=text.value, file?:File){
  const snap:Snap={kind,body,file,id:crypto.randomUUID()};
  if(kind==="text"){ if(!body.trim()) return; if(text.value===body) text.value=""; }
  showEmoji.value=showPlus.value=false;
  if(!(await deliver(snap))){ if(!stopped){ failed.value.push(snap); home.toast("没发出去，点重试"); } }
  else if(!stopped) void load();
}
async function retry(i:number){
  const snap=failed.value[i]; if(!snap) return;
  if(await deliver(snap)){ if(!stopped){ failed.value.splice(i,1); void load(); } }
  else if(!stopped) home.toast("还是没发出去，检查网络");
}
function onEnter(e:KeyboardEvent){ if(e.isComposing||(e as any).keyCode===229) return; void send(); }
function onFile(e:Event){ const f=(e.target as HTMLInputElement).files?.[0]; if(f) void send("image","",f); (e.target as HTMLInputElement).value=""; }
// press-and-hold recording: release sends, slide up cancels
let rec:MediaRecorder|null=null, stream:MediaStream|null=null, chunks:Blob[]=[];
let recCancelled=false, recStartY=0, recTimer=0, starting=false;
const recSession=new RecorderSession();
function releaseMic(){ stream?.getTracks().forEach(tr=>tr.stop()); stream=null; }
async function recDown(e:PointerEvent){
  if(rec||starting) return; starting=true; recCancelled=false; cancelHint.value=false; recStartY=e.clientY;
  const session=recSession.begin();
  try{
    const got=await navigator.mediaDevices.getUserMedia({audio:true});
    stream=recSession.settle(session,got);
    if(!stream||stopped||!voiceMode.value){ releaseMic(); return; }
    chunks=[]; rec=new MediaRecorder(stream);
    const mime=rec.mimeType||"audio/mp4";
    rec.ondataavailable=(ev)=>chunks.push(ev.data);
    rec.onstop=()=>{
      clearTimeout(recTimer); releaseMic(); const done=rec; rec=null; recording.value=false;
      if(!recCancelled&&chunks.length) void send("voice","",new File(chunks,"v",{type:mime}));
      chunks=[];
    };
    rec.start(); recording.value=true;
    recTimer=window.setTimeout(()=>{ if(rec) rec.stop(); },60000);
  }catch{ releaseMic(); home.toast("麦克风没打开，检查权限"); }
  finally{ starting=false; }
}
function recMove(e:PointerEvent){ cancelHint.value=recStartY-e.clientY>70; recCancelled=cancelHint.value; }
function recUp(){ recSession.invalidate(); if(rec) rec.stop(); }
function recCancel(){ recSession.invalidate(); recCancelled=true; if(rec) rec.stop(); }
function onHide(){ if(stopped) return; if(document.hidden){ recCancel(); stopVoice(); } else void load(); }
// single playback, tap again to stop
let audioCtx:AudioContext|null=null, audioSrc:AudioBufferSourceNode|null=null;
function stopVoice(){ try{audioSrc?.stop();}catch{} audioSrc=null; playingId.value=0; }
async function playVoice(id:number){
  if(playingId.value===id) return stopVoice();
  stopVoice();
  try{
    const r=await fetch(`/api/chat/${id}/media`,{credentials:"include"});
    if(!r.ok) throw Error();
    const buf=await r.arrayBuffer();
    if(stopped) return;
    audioCtx??=new AudioContext();
    const audio=await audioCtx.decodeAudioData(buf);
    if(stopped) return;
    audioSrc=audioCtx.createBufferSource(); audioSrc.buffer=audio;
    audioSrc.connect(audioCtx.destination); playingId.value=id;
    audioSrc.onended=()=>{ if(playingId.value===id) playingId.value=0; };
    audioSrc.start();
  }catch{ playingId.value=0; home.toast("语音播放失败"); }
}
const fmt = (t: number) => new Date(t * 1000).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const gap = (i: number) => i === 0 || msgs.value[i].created - msgs.value[i-1].created > 300;
onMounted(() => {
  void load(true);
  timer = window.setInterval(()=>{ if(!document.hidden) void load(); }, 3000);
  document.addEventListener("visibilitychange", onHide);
  savedScrollY = window.scrollY;
  nextTick(applyViewport);
  window.visualViewport?.addEventListener("resize", scheduleViewport);
  window.visualViewport?.addEventListener("scroll", scheduleViewport);
  window.addEventListener("resize", scheduleViewport);
  window.addEventListener("orientationchange", onOrient);
  document.addEventListener("visibilitychange", onVisible);
});
onUnmounted(() => {
  stopped=true; ctrl?.abort(); clearInterval(timer); recCancel(); releaseMic(); stopVoice();
  document.removeEventListener("visibilitychange", onHide);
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
    <header class="chat-top">
      <button type="button" class="chat-back" aria-label="返回" @click="$emit('exit')"><span class="chat-back-inner" aria-hidden="true">‹</span></button>
      <button type="button" class="capsule" :aria-label="`${peer?.name || ''}，我们的聊天`" :title="peer?.name || ''">
        <span class="capsule-inner"><b class="capsule-name">{{ peer?.name }}</b><small>我们的聊天</small></span>
      </button>
      <span class="chat-top-spacer" aria-hidden="true"></span>
    </header>
    <div ref="box" class="msgs" @scroll="onScroll">
      <template v-for="(m, i) in msgs" :key="m.id">
        <p v-if="gap(i)" class="time">{{ fmt(m.created) }}</p>
        <div class="row" :data-id="m.id" :class="{ mine: m.uid === s.me }">
          <img class="avatar" :src="stickerUrl(m.uid === 1 ? 'bear-idle' : 'bunny-idle')" alt="" />
          <div class="bubble" :class="{ sticker: m.kind === 'sticker', media: m.kind === 'image' }">
            <img v-if="m.kind === 'sticker'" :src="stickerUrl(m.body)" alt="贴纸" />
            <img v-else-if="m.kind === 'image'" :src="`/api/chat/${m.id}/media`" alt="图片" loading="lazy" @click="preview = m.id" />
            <button v-else-if="m.kind === 'voice'" class="voice-btn" @click="playVoice(m.id)">{{ playingId===m.id ? "■ 停止" : "▶ 语音" }}</button>
            <span v-else>{{ m.body }}</span>
          </div>
        </div>
</template>
    </div>
    <button v-if="newBelow" class="new-below" @click="jumpLatest">{{ newBelow }} 条新消息 ↓</button>
    <div v-if="failed.length" class="failed"><span>有消息没发出去</span><button v-for="(f,i) in failed" :key="f.id" @click="retry(i)">重试{{ failed.length>1 ? i+1 : "" }}</button></div>
    <Teleport to="body"><div v-if="preview" class="chat-preview" @click="preview = 0"><img :src="`/api/chat/${preview}/media`" alt="大图" /></div></Teleport>
    <div v-if="showEmoji" class="panel stickers">
      <button v-for="n in stickers" :key="n" @click="send('sticker', n)"><img :src="stickerUrl(n)" alt="" /></button>
    </div>
    <div v-if="showPlus" class="panel plus">
      <label><img class="chat-icon" src="./art/crayon/review.png" alt="" /> 图片<input type="file" accept="image/*" hidden @change="onFile" /></label>
      <button @click="send('text', '❤️')">❤️ 爱心</button>
    </div>
    <footer>
      <button @click="recCancel(); voiceMode = !voiceMode"><img class="chat-icon" src="./art/crayon/chat-mic.png" alt="语音" /></button>
      <button v-if="voiceMode" class="hold" @pointerdown.prevent="recDown" @pointermove="recMove" @pointerup="recUp" @pointercancel="recCancel" @contextmenu.prevent>{{ recording ? (cancelHint ? "松开取消" : "松开发送，上滑取消") : "按住说话" }}</button>
      <input v-else v-model="text" placeholder="发消息" @keydown.enter="onEnter" />
      <button @click="showEmoji = !showEmoji; showPlus = false"><img class="chat-icon" src="./art/crayon/chat-emoji.png" alt="表情" /></button>
      <button v-if="!text" @click="showPlus = !showPlus; showEmoji = false"><img class="chat-icon" src="./art/crayon/chat-plus.png" alt="更多" /></button>
      <button v-else class="send" @click="send()">发送</button>
    </footer>
  </div>
</template>
<style scoped>
.chat{position:fixed;inset:0;z-index:40;height:100dvh;padding-bottom:0;box-sizing:border-box;background:#fcf0dd;display:flex;flex-direction:column;color:#6b4f3a;--chat-col-pad:max(20px,calc((100% - 820px)/2 + 20px))}
/* Floating top controls: the transparent container never takes
   gestures, so messages show and scroll beside the capsule; only the
   back button and the capsule itself are touchable (>=44px targets,
   38px visuals, clear of the safe area). */
.chat-top{position:absolute;top:0;left:0;right:0;z-index:6;pointer-events:none;background:transparent;border:0;display:grid;grid-template-columns:44px minmax(0,1fr) 44px;align-items:center;box-sizing:border-box;padding:calc(8px + env(safe-area-inset-top)) var(--chat-col-pad) 0}
.chat-back{pointer-events:auto;width:44px;height:44px;padding:0;background:none;border:0;display:grid;place-items:center;color:#8a6a4f}
.chat-back-inner{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;font-size:26px;line-height:1;background:rgba(255,250,242,.85);backdrop-filter:blur(16px) saturate(1.5);-webkit-backdrop-filter:blur(16px) saturate(1.5);box-shadow:0 4px 14px rgba(140,90,40,.14)}
.capsule{pointer-events:auto;justify-self:center;min-width:0;max-width:100%;min-height:44px;padding:3px 0;background:none;border:0;box-sizing:border-box;color:#6b4f3a}
.capsule-inner{height:38px;box-sizing:border-box;display:flex;align-items:center;gap:8px;padding:0 18px;border-radius:999px;background:rgba(255,250,242,.85);backdrop-filter:blur(16px) saturate(1.5);-webkit-backdrop-filter:blur(16px) saturate(1.5);box-shadow:0 4px 14px rgba(140,90,40,.14)}
.capsule-name{font-size:16px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.capsule small{flex:none;color:#a98a6d;font-size:11px;white-space:nowrap}
/* List runs full height under the controls; top padding lets the
   earliest message scroll completely clear of them. Wide screens:
   background spans full width, content sits in the 820px column. */
.msgs{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:calc(64px + env(safe-area-inset-top)) var(--chat-col-pad) 16px;box-sizing:border-box;scrollbar-width:none}.msgs::-webkit-scrollbar{display:none}
.time{text-align:center;color:#b39a7d;font-size:11px;margin:16px 0}
.row{display:flex;gap:10px;margin:12px 0;align-items:flex-start}.row.mine{flex-direction:row-reverse}
.avatar{width:42px;height:42px;border-radius:50%;object-fit:cover;background:#fffaf2;box-shadow:0 4px 12px rgba(140,90,40,.14)}
.bubble{background:#fffaf2;color:#6b4f3a;border-radius:20px;padding:11px 15px;max-width:68%;font-size:15px;line-height:1.5;word-break:break-word;box-shadow:0 6px 18px rgba(140,90,40,.10)}
.mine .bubble{background:linear-gradient(135deg,#f6c9b8,#eeb39e);color:#7a3b2e;border-bottom-right-radius:6px}
.row:not(.mine) .bubble{border-bottom-left-radius:6px}
.bubble.sticker,.bubble.media{background:none!important;padding:0;box-shadow:none}.bubble img{max-width:150px;border-radius:16px;display:block}
.panel{flex:none;background:rgba(255,250,242,.85);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border-top:1px solid rgba(140,90,40,.08);padding:16px var(--chat-col-pad)}
.stickers{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}.stickers button{background:none;border:0}.stickers img{width:64px;height:64px;object-fit:contain}
.plus{display:flex;gap:16px}.plus label,.plus button{background:#fffaf2;border:0;border-radius:20px;padding:16px 20px;font-size:14px;color:#6b4f3a;font-weight:600;box-shadow:0 6px 18px rgba(140,90,40,.10)}
footer{flex:none;display:flex;gap:10px;align-items:center;padding:10px var(--chat-col-pad) calc(10px + var(--chat-reserve, 0px));background:rgba(255,250,242,.72);backdrop-filter:blur(24px) saturate(1.6);-webkit-backdrop-filter:blur(24px) saturate(1.6);border-top:1px solid rgba(140,90,40,.08)}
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
.new-below{position:absolute;right:var(--chat-col-pad);bottom:150px;z-index:5;background:#b94f40;color:#fff;border:0;border-radius:999px;padding:8px 14px;font-weight:800;box-shadow:0 6px 16px rgba(185,79,64,.35)}.failed{flex:none;display:flex;gap:10px;align-items:center;padding:8px var(--chat-col-pad);color:#b94f40;font-size:13px}.failed button{background:#fffaf2;border:1px solid #e8b4a6;border-radius:999px;padding:5px 12px;color:#b94f40;font-weight:800}.hold{touch-action:none;user-select:none;-webkit-user-select:none}.voice-btn{background:none;border:0;font-size:16px;color:inherit;padding:4px 8px}
</style>
