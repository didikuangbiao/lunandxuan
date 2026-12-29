<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from "vue";
import { useHome } from "./store";
import { captureAnchor, chatReserve, keyboardOpen, restoredScrollTop } from "./viewport";
import { ChatSync } from "./chatSync";
import { RecorderSession } from "./recorderSession";
import { HistoryDurations, VoiceTimer, resolveDurationMs, voiceBars, voiceLabel, voiceSeconds, voiceWidth } from "./voiceDuration";
const home = useHome();
const s = home.state!;
const peer = s.users.find((u: any) => u.id !== s.me);
const meName = s.users.find((u: any) => u.id === s.me)?.name || "我";
type Msg = { id: number; uid: number; kind: string; body: string; created: number; duration_ms?: number | null };
const syncState = new ChatSync();
const msgs = ref<Msg[]>([]);
const preview = ref(0);
const hasMore = ref(false);
function publish(){
  for (const m of syncState.msgs)
    if (m.kind === "voice" && m.duration_ms == null) {
      const cached = historyDurations.cached(m.id);
      if (cached !== null) m.duration_ms = cached;
    }
  msgs.value=[...syncState.msgs]; hasMore.value=syncState.historyHasMore;
  void nextTick(scanVoiceRows);
}
const newBelow = ref(0);
const failed = ref<{kind:string;body:string;file?:File;id:string;duration_ms?:number}[]>([]);
const recording = ref(false);
const cancelHint = ref(false);
const playingId = ref(0);
const text = ref("");
const showEmoji = ref(false);
const THEMES=[["A","奶油纸 · 彩铅日常"],["B","极简 · 留白"],["C","海边 · 晨光"],["D","手帐 · 给你的便签"],["E","星夜 · 耳边私语"],["F","漫画 · 气泡派对"]];
const savedTheme = ref((s as any).chatTheme?.theme || localStorage.getItem("chat-theme-"+s.me) || "A");
const themeRev = ref((s as any).chatTheme?.rev || 0);
const previewTheme = ref("");
const theme = () => previewTheme.value || savedTheme.value;
const showThemes = ref(false);
const themeMsg = ref("");
function openThemes(){ if(recording.value) return; previewTheme.value=savedTheme.value; showThemes.value=true; }
function cancelThemes(){ previewTheme.value=""; showThemes.value=false; }
async function useTheme(){
  const pick=previewTheme.value||savedTheme.value;
  try{
    const r=await fetch("/api/chat/theme",{method:"PUT",credentials:"include",headers:{"Content-Type":"application/json","X-Home":"1"},body:JSON.stringify({theme:pick})});
    if(!r.ok) throw new Error();
    const d=await r.json();
    if(d.rev>=themeRev.value){ savedTheme.value=d.theme; themeRev.value=d.rev; localStorage.setItem("chat-theme-"+s.me,d.theme); }
    previewTheme.value=""; showThemes.value=false; themeMsg.value="";
  }catch{ themeMsg.value="未同步，请重试"; }
}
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

// --- Legacy voice durations (stored duration_ms is NULL) ---
// Only rows actually intersecting the list are resolved, at most two
// at a time (HistoryDurations), metadata first then silent decode.
// This never plays audio, never marks read, and never rewrites the
// stored recording; it only fills the seconds shown on the bubble.
function metadataDuration(id: number, signal: AbortSignal): Promise<number | null> {
  return new Promise((resolve) => {
    const audio = new Audio();
    let done = false;
    const finish = (v: number | null) => {
      if (done) return; done = true;
      clearTimeout(timer); signal.removeEventListener("abort", onAbort);
      audio.removeAttribute("src"); audio.load();
      resolve(v);
    };
    const onAbort = () => finish(null);
    const timer = window.setTimeout(() => finish(null), 10000);
    signal.addEventListener("abort", onAbort);
    audio.preload = "metadata";
    audio.onloadedmetadata = () =>
      finish(Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration * 1000 : null);
    audio.onerror = () => finish(null);
    audio.src = `/api/chat/${id}/media`;
  });
}
async function decodeDuration(id: number, signal: AbortSignal): Promise<number | null> {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal.addEventListener("abort", onAbort);
  const timer = window.setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(`/api/chat/${id}/media`, { credentials: "include", signal: ctrl.signal });
    if (!r.ok) return null;
    const buf = await r.arrayBuffer();
    if (signal.aborted) return null;
    const Ctx = window.OfflineAudioContext || (window as any).webkitOfflineAudioContext;
    const ctx = Ctx ? new Ctx(1, 1, 44100) : new AudioContext();
    const audio = await ctx.decodeAudioData(buf);
    return audio.duration > 0 ? audio.duration * 1000 : null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}
const historyDurations = new HistoryDurations(
  s.me,
  (id, signal) => resolveDurationMs({
    metadata: () => metadataDuration(id, signal),
    decode: () => decodeDuration(id, signal),
  }),
  (id, ms) => { if (!stopped && syncState.setDuration(id, ms)) publish(); },
);
let voiceObserver: IntersectionObserver | null = null;
const observedRows = new WeakSet<Element>();
function scanVoiceRows() {
  if (stopped || !box.value || typeof IntersectionObserver === "undefined") return;
  voiceObserver ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const id = Number((entry.target as HTMLElement).dataset.id) || 0;
      if (!id) continue;
      const msg = syncState.msgs.find((m) => m.id === id);
      if (entry.isIntersecting && !document.hidden && msg?.duration_ms == null)
        historyDurations.enqueue(id);
      else historyDurations.cancelQueued(id); // offscreen: drop queued work
    }
  }, { root: box.value, threshold: 0.05 });
  const view = box.value.getBoundingClientRect();
  for (const row of box.value.querySelectorAll<HTMLElement>('.row[data-kind="voice"]')) {
    if (!observedRows.has(row)) { observedRows.add(row); voiceObserver.observe(row); }
    // Also enqueue rows already on screen: the observer does not
    // re-fire for a row that was visible while backgrounded, and
    // enqueue() dedupes/cools down, so rescanning is harmless.
    const id = Number(row.dataset.id) || 0;
    const msg = syncState.msgs.find((m) => m.id === id);
    const r = row.getBoundingClientRect();
    if (id && !document.hidden && msg?.duration_ms == null &&
        r.bottom > view.top && r.top < view.bottom)
      historyDurations.enqueue(id);
  }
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
type Snap={kind:string;body:string;file?:File;id:string;duration_ms?:number};
async function deliver(snap:Snap):Promise<boolean>{
  const fd=new FormData(); fd.append("kind",snap.kind); fd.append("body",snap.body);
  fd.append("request_id",snap.id); if(snap.file) fd.append("file",snap.file);
  if(snap.duration_ms) fd.append("duration_ms",String(snap.duration_ms));
  try{
    const r=await fetch("/api/chat",{method:"POST",credentials:"include",headers:{"X-Home":"1"},body:fd});
    if(!r.ok) throw Error();
    const msg=await r.json(); if(stopped) return true;
    syncState.applySent(msg); publish(); void scroll(); return true;
  }catch{ return false; }
}
async function send(kind="text", body=text.value, file?:File, duration_ms?:number){
  const snap:Snap={kind,body,file,id:crypto.randomUUID(),duration_ms};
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
const voiceTimer=new VoiceTimer();
function releaseMic(){ stream?.getTracks().forEach(tr=>tr.stop()); stream=null; }
async function recDown(e:PointerEvent){
  if(rec||starting) return; starting=true; recCancelled=false; cancelHint.value=false; recStartY=e.clientY;
  const session=recSession.begin();
  try{
    const got=await navigator.mediaDevices.getUserMedia({audio:true});
    stream=recSession.settle(session,got);
    if(!stream||stopped||!voiceMode.value){ releaseMic(); return; }
    // Pick a supported container explicitly (same order as
    // Recorder.vue): rec.mimeType can be empty, and guessing mp4 for
    // a WebM recording makes the server reject the voice.
    const mime=["audio/mp4","audio/webm","audio/ogg"]
      .find(m=>MediaRecorder.isTypeSupported(m));
    if(!mime) throw Error();
    chunks=[]; rec=new MediaRecorder(stream,{mimeType:mime});
    rec.ondataavailable=(ev)=>chunks.push(ev.data);
    rec.onstart=()=>{
      // Timing starts only when the recorder truly starts: permission
      // wait before this point is not part of the voice.
      voiceTimer.start(performance.now()); recording.value=true;
      recTimer=window.setTimeout(()=>{ if(rec) rec.stop(); },60000);
    };
    rec.onstop=()=>{
      clearTimeout(recTimer); releaseMic(); rec=null; recording.value=false;
      const durationMs=voiceTimer.freeze(performance.now()) ?? undefined;
      if(!recCancelled&&chunks.length)
        void send("voice","",new File(chunks,"v",{type:mime}),durationMs);
      chunks=[];
    };
    rec.start();
  }catch{ releaseMic(); home.toast("麦克风没打开，检查权限"); }
  finally{ starting=false; }
}
function recMove(e:PointerEvent){ cancelHint.value=recStartY-e.clientY>70; recCancelled=cancelHint.value; }
function recUp(){ recSession.invalidate(); if(rec) rec.stop(); }
function recCancel(){ recSession.invalidate(); recCancelled=true; if(rec) rec.stop(); }
function onHide(){ if(stopped) return; if(document.hidden){ recCancel(); stopVoice(); } else void load(); }
// Single playback, tap again to stop. playSeq invalidates in-flight
// fetch/decode when switching, stopping, hiding or unmounting, so a
// stale request can never start sound late. Total seconds stay on
// screen; bars colour in as progress advances.
let audioCtx:AudioContext|null=null, audioSrc:AudioBufferSourceNode|null=null;
let playSeq=0, playRaf=0, playStartedAt=0, playTotalMs=0;
const playProgress=ref(0);
function stopVoice(){
  playSeq++; cancelAnimationFrame(playRaf);
  try{audioSrc?.stop();}catch{} audioSrc=null; playingId.value=0; playProgress.value=0;
}
function tickProgress(seq:number){
  if(seq!==playSeq||!playingId.value) return;
  playProgress.value=playTotalMs>0
    ? Math.min(1,(performance.now()-playStartedAt)/playTotalMs) : 0;
  playRaf=requestAnimationFrame(()=>tickProgress(seq));
}
async function playVoice(id:number){
  if(playingId.value===id) return stopVoice();
  stopVoice();
  const seq=++playSeq;
  try{
    const r=await fetch(`/api/chat/${id}/media`,{credentials:"include"});
    if(!r.ok) throw Error();
    const buf=await r.arrayBuffer();
    if(stopped||seq!==playSeq) return;
    audioCtx??=new AudioContext();
    const audio=await audioCtx.decodeAudioData(buf);
    if(stopped||seq!==playSeq||document.hidden) return;
    const msg=msgs.value.find(m=>m.id===id);
    playTotalMs=msg?.duration_ms ?? Math.round(audio.duration*1000);
    if(msg?.duration_ms==null&&syncState.setDuration(id,playTotalMs)) publish();
    audioSrc=audioCtx.createBufferSource(); audioSrc.buffer=audio;
    audioSrc.connect(audioCtx.destination); playingId.value=id;
    playStartedAt=performance.now(); playProgress.value=0;
    audioSrc.onended=()=>{
      if(seq===playSeq){ playingId.value=0; playProgress.value=0; audioSrc=null; }
    };
    audioSrc.start();
    tickProgress(seq);
  }catch{ if(seq===playSeq){ playingId.value=0; home.toast("语音播放失败"); } }
}
function voiceAria(m:Msg){
  const s=voiceSeconds(m.duration_ms);
  const tail=s===null?"":`，${s} 秒`;
  return playingId.value===m.id?`停止语音${tail}`:`播放语音${tail}`;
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
  historyDurations.dispose(); voiceObserver?.disconnect(); voiceObserver=null;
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
  <div ref="root" class="chat" :data-theme="theme()" :style="{ '--chat-reserve': reserve + 'px' }">
    <header class="chat-top">
      <button type="button" class="chat-back" aria-label="返回" @click="$emit('exit')"><span class="chat-back-inner" aria-hidden="true">‹</span></button>
      <button type="button" class="capsule" @click="openThemes" :aria-label="`${peer?.name || ''}，我们的聊天`" :title="peer?.name || ''">
        <span class="capsule-inner"><b class="capsule-name">{{ peer?.name }}</b><small>我们的聊天</small></span>
      </button>
      <span class="chat-top-spacer" aria-hidden="true"></span>
    </header>
    <div ref="box" class="msgs" @scroll="onScroll">
      <template v-for="(m, i) in msgs" :key="m.id">
        <p v-if="gap(i)" class="time">{{ fmt(m.created) }}</p>
        <div class="row" :data-id="m.id" :data-kind="m.kind" :class="{ mine: m.uid === s.me }">
          <img class="avatar" :src="stickerUrl(m.uid === 1 ? 'bear-idle' : 'bunny-idle')" alt="" />
          <div class="bubble" :class="{ sticker: m.kind === 'sticker', media: m.kind === 'image' }">
            <img v-if="m.kind === 'sticker'" :src="stickerUrl(m.body)" alt="贴纸" />
            <img v-else-if="m.kind === 'image'" :src="`/api/chat/${m.id}/media`" alt="图片" loading="lazy" @click="preview = m.id" />
            <button v-else-if="m.kind === 'voice'" class="voice-btn" :style="{ width: voiceWidth(m.duration_ms) + 'px' }" :aria-label="voiceAria(m)" @click="playVoice(m.id)">
              <span class="voice-icon" aria-hidden="true">{{ playingId===m.id ? "■" : "▶" }}</span>
              <span class="wave" aria-hidden="true"><i v-for="(h, bi) in voiceBars(m.duration_ms)" :key="bi" :class="{ played: playingId===m.id && bi < playProgress * voiceBars(m.duration_ms).length }" :style="{ height: h + 'px' }"></i></span>
              <span class="voice-sec">{{ voiceLabel(m.duration_ms) }}</span>
            </button>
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
    <div v-if="showThemes" class="theme-panel" role="dialog" aria-label="聊天外观">
      <div class="theme-head"><b>聊天外观</b><button @click="cancelThemes" aria-label="关闭">✕</button></div>
      <div class="theme-grid">
        <button v-for="[id,name] in THEMES" :key="id" class="theme-card" :data-theme="id" :class="{sel:previewTheme===id}" @click="previewTheme=id">
          <span class="tc-name">{{ name }}<i v-if="savedTheme===id"> ✓ 当前</i></span>
          <span class="tc-row"><em class="tc-peer">早呀</em></span>
          <span class="tc-row mine"><em class="tc-me">想你啦 ▶ 3″</em></span>
        </button>
      </div>
      <p v-if="themeMsg" class="theme-msg">{{ themeMsg }}</p>
      <div class="theme-actions"><button @click="cancelThemes">取消</button><button class="send" @click="useTheme">使用</button></div>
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
.new-below{position:absolute;right:var(--chat-col-pad);bottom:150px;z-index:5;background:#b94f40;color:#fff;border:0;border-radius:999px;padding:8px 14px;font-weight:800;box-shadow:0 6px 16px rgba(185,79,64,.35)}.failed{flex:none;display:flex;gap:10px;align-items:center;padding:8px var(--chat-col-pad);color:#b94f40;font-size:13px}.failed button{background:#fffaf2;border:1px solid #e8b4a6;border-radius:999px;padding:5px 12px;color:#b94f40;font-weight:800}.hold{touch-action:none;user-select:none;-webkit-user-select:none}.voice-btn{display:flex;align-items:center;gap:8px;max-width:min(196px,58vw);height:30px;box-sizing:border-box;background:none;border:0;font-size:15px;color:inherit;padding:2px 2px;cursor:pointer}
.voice-icon{flex:none;font-size:13px;line-height:1}
.wave{flex:1;display:flex;align-items:center;gap:3px;min-width:0}
.wave i{flex:none;width:3px;border-radius:2px;background:currentColor;opacity:.35}
.wave i.played{background:#b94f40;opacity:1}
.voice-sec{flex:none;min-width:30px;text-align:right;font-variant-numeric:tabular-nums;font-weight:700}

.theme-panel{position:fixed;left:50%;transform:translateX(-50%);bottom:0;width:min(560px,100%);max-height:82dvh;overflow:auto;background:#fffaf2;border-radius:24px 24px 0 0;box-shadow:0 -8px 32px rgba(80,50,20,.2);padding:18px 20px calc(18px + env(safe-area-inset-bottom));z-index:70;box-sizing:border-box}
@media(min-width:700px){.theme-panel{bottom:50%;transform:translate(-50%,50%);border-radius:24px}}
.theme-head{display:flex;justify-content:space-between;align-items:center}.theme-head button{background:none;border:0;font-size:18px}
.theme-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:14px 0}
.theme-card{border:2px solid transparent;border-radius:16px;padding:12px;text-align:left;display:grid;gap:8px;cursor:pointer}
.theme-card.sel{border-color:#b94f40}
.tc-name{font-weight:800;font-size:13px}.tc-row{display:flex}.tc-row.mine{justify-content:flex-end}
.tc-peer,.tc-me{font-style:normal;padding:6px 10px;border-radius:14px;font-size:13px}
.theme-actions{display:flex;justify-content:flex-end;gap:12px}.theme-msg{color:#b94f40}
.chat[data-theme="B"]{background:#f4f6f4 !important;color:#223}.chat[data-theme="B"] .bubble{background:#fff!important;border:1px solid #dde5dd;color:#223!important}.chat[data-theme="B"] .row.mine .bubble{background:#14532d!important;color:#fff!important}
.chat[data-theme="C"]{background:linear-gradient(180deg,#bfe6f2,#e8f7ee 55%,#fdf3d8) !important}.chat[data-theme="C"] .bubble{background:rgba(255,255,255,.72)!important;backdrop-filter:blur(8px)}.chat[data-theme="C"] .row.mine .bubble{background:rgba(255,183,140,.85)!important}
.chat[data-theme="D"]{background:repeating-linear-gradient(180deg,#fffdf4 0 30px,#e8dfc8 30px 31px) !important}.chat[data-theme="D"] .bubble{background:#fff8c9!important;border-radius:4px;box-shadow:2px 3px 0 rgba(140,90,40,.18)}.chat[data-theme="D"] .avatar{border-radius:4px;border:2px dashed #c9a86a}
.chat[data-theme="E"]{background:radial-gradient(circle at 20% 15%,#2b3a67,#0d1530 70%) !important;color:#e8ecff}.chat[data-theme="E"] .bubble{background:transparent!important;border:0;box-shadow:none;color:#e8ecff!important}.chat[data-theme="E"] .row.mine .bubble{color:#ffd98a!important}.chat[data-theme="E"] .capsule-inner{background:rgba(20,30,60,.75);color:#fff}
.chat[data-theme="F"]{background:#f3efff !important;background-image:radial-gradient(#d9ccff 1.5px,transparent 1.5px);background-size:18px 18px}.chat[data-theme="F"] .bubble{background:#fff!important;border:2px solid #333;box-shadow:3px 3px 0 #333;border-radius:18px}.chat[data-theme="F"] .row.mine .bubble{background:#ffe14d!important}
.theme-card[data-theme="A"]{background:#fcf0dd}.theme-card[data-theme="B"]{background:#f4f6f4}.theme-card[data-theme="C"]{background:linear-gradient(180deg,#bfe6f2,#fdf3d8)}.theme-card[data-theme="D"]{background:#fffdf4}.theme-card[data-theme="E"]{background:#16224d;color:#fff}.theme-card[data-theme="F"]{background:#f3efff}
.tc-peer{background:#fff}.tc-me{background:#f6c9b8}
</style>
