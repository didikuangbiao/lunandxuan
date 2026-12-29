<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from "vue";
import Sketch from "./Sketch.vue";
import { dayOf, grid, shift } from "./date";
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
  let max = 0;
  for (const row of el.querySelectorAll<HTMLElement>(".row[data-id]")) {
    const r = row.getBoundingClientRect();
    if (r.top < view.bottom && r.bottom > view.top)
      max = Math.max(max, Number(row.dataset.id) || 0);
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
  if (loading || stopped || viewingDay.value) return;
  // Until the initial latest page succeeds, every poll retries it.
  // Falling through to after=0 would walk from the oldest message and
  // lose history paging state.
  const first = initial || !initialized;
  const dayAtStart = viewingDay.value;
  loading = true;
  const c = new AbortController();
  ctrl = c;
  try {
    const url = first ? `/api/chat?limit=50` : `/api/chat?after=${syncState.syncCursor}&limit=50`;
    const r = await fetch(url, { credentials:"include", signal:c.signal });
    if (stopped || viewingDay.value !== dayAtStart) return;
    if (!r.ok) return;
    const data = await r.json();
    if (stopped || viewingDay.value !== dayAtStart) return;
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
  const dayAtStart = viewingDay.value;
  loading = true;
  const c = new AbortController();
  ctrl = c;
  const el = box.value; const oldH = el?.scrollHeight||0, oldTop = el?.scrollTop||0;
  try {
    const r = await fetch(`/api/chat?before=${syncState.historyCursor}&limit=50`, {credentials:"include", signal:c.signal});
    if (stopped || viewingDay.value !== dayAtStart) return;
    if (!r.ok) return;
    const data = await r.json();
    if (stopped || viewingDay.value !== dayAtStart) return;
    syncState.applyHistory(data.messages||[], !!data.has_more);
    publish();
    await nextTick();
    if (!stopped && el) el.scrollTop = oldTop + (el.scrollHeight - oldH);
  } catch {} finally { loading=false; if (ctrl===c) ctrl=null; }
}
function onScroll() {
  const el=box.value; if(!el || stopped) return;
  if (openTimeId.value) openTimeId.value = 0;
  if (el.scrollTop < 80) void loadOlder();
  if (viewingDay.value && dayMore.value && el.scrollHeight - el.scrollTop - el.clientHeight < 100) void loadDayMore();
  if (!viewingDay.value && nearBottom()) { newBelow.value=0; void markRead(); }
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
    rec.ondataavailable=(ev)=>chunks.push(ev.data);
    rec.onstop=()=>{
      clearTimeout(recTimer); releaseMic(); rec=null; recording.value=false;
      const parts=chunks; chunks=[];
      if(recCancelled||!parts.length) return;
      void (async()=>{
        const raw=new Blob(parts);
        const h=new Uint8Array(await raw.slice(0,12).arrayBuffer());
        const webm=h[0]===0x1a&&h[1]===0x45&&h[2]===0xdf&&h[3]===0xa3;
        const mp4=String.fromCharCode(h[4],h[5],h[6],h[7])==="ftyp";
        const fallback=(raw.type||"").split(";")[0];
        const mime=webm?"audio/webm":mp4?"audio/mp4":(fallback==="audio/webm"||fallback==="audio/mp4"?fallback:"audio/webm");
        if(stopped) return;
        await send("voice","",new File([raw],"v",{type:mime}));
      })();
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
const fmtClock = (t: number) => new Date(t * 1000).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
const gap = (i: number) => i === 0 || msgs.value[i].created - msgs.value[i-1].created > 300;

// --- Find chat history by day (Beijing date, matching server zone) ---
function beijingToday() { return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); }
const todayStr = beijingToday();
const showSearch = ref(false);
const findTab = ref<"day" | "image">("day");
const imgItems = ref<Msg[]>([]);
const imgHasMore = ref(false);
const imgBusy = ref(false);
const imgGroups = computed(() => {
  const map = new Map<string, Msg[]>();
  const sorted = [...imgItems.value].sort((a, b) => b.created - a.created || b.id - a.id);
  for (const m of sorted) {
    const day = dayOf(m.created);
    const list = map.get(day);
    if (list) list.push(m);
    else map.set(day, [m]);
  }
  return [...map.entries()].map(([day, items]) => ({ day, items }));
});
async function loadImages(append = false) {
  if (imgBusy.value || stopped) return;
  imgBusy.value = true;
  try {
    const last = append ? imgItems.value[imgItems.value.length - 1] : null;
    const before = last ? `&before=${last.created}&before_id=${last.id}` : "";
    const r = await fetch(`/api/chat/images?limit=90${before}`, { credentials: "include" });
    if (!r.ok || stopped) return;
    const data = await r.json();
    if (stopped) return;
    const list: Msg[] = data.messages || [];
    imgItems.value = append ? [...imgItems.value, ...list] : list;
    imgHasMore.value = !!data.has_more;
  } catch {} finally { imgBusy.value = false; }
}
function switchFindTab(t: "day" | "image") {
  findTab.value = t;
  if (t === "image") void loadImages(false);
  else void loadDays();
}
const dayList = ref<{ day: string; count: number }[]>([]);
const chatDaySet = computed(() => new Set(dayList.value.map((d) => d.day)));
const calBgs = ["spring", "summer", "autumn", "winter"];
const seasonOf = () => calBgs[Math.floor(((new Date().getMonth() + 1) % 12) / 3)];
const calBg = ref(localStorage.getItem("cal-bg") || seasonOf());
const setCalBg = (b: string) => { calBg.value = b; localStorage.setItem("cal-bg", b); };
const calMonth = ref(todayStr.slice(0, 7));
const viewingDay = ref("");
const dayMore = ref(false);
const dayBusy = ref(false);
async function loadDays() {
  try {
    const r = await fetch("/api/chat/days", { credentials: "include" });
    if (r.ok && !stopped) dayList.value = (await r.json()).days || [];
  } catch {}
}
function toggleSearch() {
  showSearch.value = !showSearch.value;
  if (showSearch.value) {
    calMonth.value = (viewingDay.value || todayStr).slice(0, 7);
    void loadDays();
  }
}
function shiftCalMonth(n: number) {
  calMonth.value = shift(calMonth.value + "-01", n).slice(0, 7);
}
function pickCalDay(d: string) {
  if (!d || d > todayStr) return;
  void jumpDay(d);
}
async function jumpDay(dayStr: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayStr) || dayBusy.value) return;
  dayBusy.value = true;
  try {
    const r = await fetch(`/api/chat?day=${encodeURIComponent(dayStr)}&limit=50`, { credentials: "include" });
    if (!r.ok || stopped) { if (!stopped) home.toast("没查到，稍后再试"); return; }
    const data = await r.json();
    if (stopped) return;
    viewingDay.value = dayStr;
    showSearch.value = false;
    openTimeId.value = 0;
    syncState.applyDay(data.messages || [], !!data.has_more);
    dayMore.value = !!data.day_more;
    publish();
    await nextTick();
    if (box.value) box.value.scrollTop = 0;
  } catch { if (!stopped) home.toast("网络不好，稍后再试"); }
  finally { dayBusy.value = false; }
}
function shiftDay(n: number) {
  const base = viewingDay.value || todayStr;
  const next = new Date(Date.parse(base + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
  void jumpDay(next);
}
async function loadDayMore() {
  if (loading || stopped || !viewingDay.value || !dayMore.value || !msgs.value.length) return;
  const day = viewingDay.value;
  loading = true;
  try {
    const r = await fetch(`/api/chat?day=${encodeURIComponent(day)}&after=${msgs.value[msgs.value.length - 1].id}&limit=50`, { credentials: "include" });
    if (!r.ok || stopped || viewingDay.value !== day) return;
    const data = await r.json();
    if (stopped || viewingDay.value !== day) return;
    syncState.applyMore(data.messages || []);
    dayMore.value = !!data.day_more;
    publish();
  } catch {} finally { loading = false; }
}
async function backToLatest() {
  if (dayBusy.value) return;
  dayBusy.value = true;
  try {
    const r = await fetch("/api/chat?limit=50", { credentials: "include" });
    if (!r.ok || stopped) return;
    const data = await r.json();
    if (stopped) return;
    viewingDay.value = "";
    dayMore.value = false;
    openTimeId.value = 0;
    syncState.reset();
    syncState.applyInitial(data.messages || [], !!data.has_more);
    initialized = true;
    publish();
    newBelow.value = 0;
    await scroll();
    await markRead();
  } catch {} finally { dayBusy.value = false; }
}

// --- Swipe a message right to peek its send time; tap/scroll/swipe back hides it ---
const SWIPE_W = 84;
const openTimeId = ref(0);
const dragId = ref(0);
const dragX = ref(0);
let sx = 0, sy = 0, sId = 0, sBase = 0, sMode: "" | "swipe" | "other" = "", suppressClick = false;
function rowOffset(id: number) {
  if (dragId.value === id) return dragX.value;
  return openTimeId.value === id ? SWIPE_W : 0;
}
function trackX(id: number) { return rowOffset(id) - SWIPE_W; }
function swDown(e: PointerEvent, id: number) {
  if (e.button !== undefined && e.button !== 0) return;
  sx = e.clientX; sy = e.clientY; sId = id; sMode = "";
  sBase = openTimeId.value === id ? SWIPE_W : 0;
  dragId.value = 0; dragX.value = 0;
}
function swMove(e: PointerEvent, id: number) {
  if (sId !== id || sMode === "other") return;
  const dx = e.clientX - sx, dy = e.clientY - sy;
  if (!sMode) {
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    sMode = Math.abs(dx) > Math.abs(dy) ? "swipe" : "other";
    if (sMode !== "swipe") return;
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch {}
  }
  openTimeId.value = 0;
  dragId.value = id;
  dragX.value = Math.max(0, Math.min(SWIPE_W + 12, sBase + dx));
}
function swUp(e: PointerEvent, id: number) {
  if (sId !== id) return;
  if (sMode === "swipe") {
    openTimeId.value = (sBase + (e.clientX - sx)) >= SWIPE_W / 2 ? id : 0;
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 120);
  }
  sId = 0; sMode = ""; dragId.value = 0; dragX.value = 0;
}
function swCancel(id: number) {
  if (sId !== id) return;
  sId = 0; sMode = ""; dragId.value = 0; dragX.value = 0;
}
function rowClickCap(e: MouseEvent, _id: number) {
  if (suppressClick) {
    suppressClick = false;
    e.stopPropagation();
    e.preventDefault();
    return;
  }
  if (openTimeId.value) {
    openTimeId.value = 0;
    e.stopPropagation();
    e.preventDefault();
  }
}
function msgsClick() { if (openTimeId.value) openTimeId.value = 0; }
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
    <header>
      <button @click="$emit('exit')">‹</button>
      <div><b>{{ peer?.name }}</b><small>{{ viewingDay ? "正在按天查看" : (home.state?.users ? "我们的聊天" : "") }}</small></div>
      <button class="search-btn" aria-label="查找聊天记录" @click="toggleSearch">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 21 21" /></svg>
      </button>
    </header>
    <div v-if="showSearch" class="chat-cal-wrap">
      <div class="find-tabs">
        <button :class="{ on: findTab === 'day' }" @click="switchFindTab('day')">按日期</button>
        <button :class="{ on: findTab === 'image' }" @click="switchFindTab('image')">按图片</button>
        <button class="find-close" @click="showSearch=false">收起</button>
      </div>
      <section v-if="findTab === 'day'" class="calendar chat-cal" :class="'cal-' + calBg">
        <div class="rings" aria-hidden="true"><i v-for="n in 8" :key="n" /></div>
        <div class="between">
          <button aria-label="上个月" @click="shiftCalMonth(-1)"><Sketch name="返回" /></button>
          <b>{{ calMonth.replace("-", " 年 ") }} 月</b>
          <button aria-label="下个月" :disabled="calMonth >= todayStr.slice(0, 7)" @click="shiftCalMonth(1)"><Sketch name="前进" /></button>
        </div>
        <div class="cal-dots"><button v-for="b in calBgs" :key="b" :class="{ on: calBg === b }" :aria-label="b" @click="setCalBg(b)"></button></div>
        <div class="grid">
          <small v-for="w in '一二三四五六日'" :key="w">{{ w }}</small>
          <button v-for="(d, i) in grid(calMonth)" :key="i" :disabled="!d || d > todayStr"
            :class="{ selected: !!d && d === (viewingDay || todayStr) }" :aria-pressed="!!d && d === (viewingDay || todayStr)" :aria-label="d || undefined"
            @click="pickCalDay(d)">
            {{ d ? Number(d.slice(-2)) : "" }}
            <span v-if="d"><i v-if="chatDaySet.has(d)" class="dot4" /></span>
          </button>
        </div>
        <div class="chat-cal-legend">
          <small><i class="dot4" />有聊天记录</small>
          <button class="cal-today-btn" :disabled="dayBusy" @click="pickCalDay(todayStr)">回到今天</button>
        </div>
      </section>
      <div v-else class="img-find">
        <div v-if="!imgGroups.length && !imgBusy" class="img-empty">还没有发过图片，发一张试试吧</div>
        <div v-for="g in imgGroups" :key="g.day" class="img-group">
          <div class="ig-head" @click="jumpDay(g.day)"><b>{{ g.day }}</b><span>{{ g.items.length }} 张 ›</span></div>
          <div class="ig-grid">
            <button v-for="m in g.items" :key="m.id" @click="preview = m.id">
              <img :src="`/api/chat/${m.id}/media`" :alt="g.day + ' 的图片'" loading="lazy" />
            </button>
          </div>
        </div>
        <button v-if="imgHasMore" class="ig-more" :disabled="imgBusy" @click="loadImages(true)">{{ imgBusy ? "加载中…" : "加载更早的图片" }}</button>
        <p v-else-if="imgGroups.length" class="ig-end">已经到底啦 · 点日期可查看当天聊天</p>
      </div>
    </div>
    <div v-if="viewingDay" class="day-bar">
      <button @click="shiftDay(-1)">‹ 前一天</button>
      <b>{{ viewingDay }}</b>
      <button :disabled="viewingDay >= todayStr" @click="shiftDay(1)">后一天 ›</button>
      <button class="ds-latest" @click="backToLatest">回到最新</button>
    </div>
    <div ref="box" class="msgs" @scroll="onScroll" @click="msgsClick">
      <template v-for="(m, i) in msgs" :key="m.id">
        <p v-if="gap(i)" class="time">{{ fmt(m.created) }}</p>
        <div class="swipe-item">
          <div class="swipe-track" :class="{ dragging: dragId === m.id }" :style="{ transform: `translateX(${trackX(m.id)}px)` }"
            @pointerdown="swDown($event, m.id)" @pointermove="swMove($event, m.id)" @pointerup="swUp($event, m.id)" @pointercancel="swCancel(m.id)"
            @click.capture="rowClickCap($event, m.id)">
            <span class="swipe-time">{{ fmtClock(m.created) }}</span>
            <div class="row" :data-id="m.id" :class="{ mine: m.uid === s.me }">
              <img class="avatar" :src="stickerUrl(m.uid === 1 ? 'bear-idle' : 'bunny-idle')" alt="" />
              <div class="bubble" :class="{ sticker: m.kind === 'sticker', media: m.kind === 'image' }">
                <img v-if="m.kind === 'sticker'" :src="stickerUrl(m.body)" alt="贴纸" />
                <img v-else-if="m.kind === 'image'" :src="`/api/chat/${m.id}/media`" alt="图片" loading="lazy" @click="preview = m.id" />
                <button v-else-if="m.kind === 'voice'" class="voice-btn" @click="playVoice(m.id)">{{ playingId===m.id ? "■ 停止" : "▶ 语音" }}</button>
                <span v-else>{{ m.body }}</span>
              </div>
            </div>
          </div>
        </div>
</template>
      <p v-if="viewingDay && !msgs.length" class="empty-day">{{ dayBusy ? "查找中…" : "这一天没有聊天记录" }}</p>
      <p v-if="viewingDay && dayMore" class="more-hint" @click="loadDayMore">往下翻还有当天后续消息，点此继续加载</p>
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
.chat{position:fixed;inset:0;z-index:40;height:100dvh;padding-bottom:0;box-sizing:border-box;background:#fcf0dd;display:flex;flex-direction:column;color:#6b4f3a}
header{flex:none;display:flex;align-items:center;gap:12px;padding:calc(12px + env(safe-area-inset-top)) 20px 12px;background:rgba(255,250,242,.72);backdrop-filter:blur(20px) saturate(1.6);-webkit-backdrop-filter:blur(20px) saturate(1.6);border-bottom:1px solid rgba(140,90,40,.08)}
header button{font-size:28px;background:none;border:0;color:#8a6a4f}header div{flex:1;text-align:center;display:grid}header b{color:#6b4f3a;font-weight:800;font-size:17px}header small{color:#a98a6d;font-size:11px}
header .search-btn{width:40px;height:40px;display:grid;place-items:center;padding:0}.search-btn svg{width:23px;height:23px;fill:none;stroke:#8a6a4f;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
.chat-cal-wrap{flex:none;max-height:66vh;overflow-y:auto;padding:2px 14px 10px;background:#f7e8cf}
.find-tabs{display:flex;gap:8px;align-items:center;margin:8px 0 4px}
.find-tabs button{border-radius:999px;padding:7px 16px;background:#fffaf2;border:1px solid #e8d5b8;color:#6b4f3a;font-size:13px;font-weight:700}
.find-tabs button.on{background:#b94f40;color:#fff;border-color:#b94f40}
.find-tabs .find-close{margin-left:auto;background:none;border-color:transparent;color:#a98a6d;padding:6px 8px}
.img-find{background:#fff5e6 url("./art/paper.png") repeat;background-size:110px auto;border-radius:20px;border:1px solid rgba(140,90,40,.12);box-shadow:0 6px 20px rgba(140,90,40,.1);padding:12px 14px;margin:8px 0 4px}
.img-empty{text-align:center;color:#b39a7d;font-size:13px;padding:32px 0}
.img-group{margin-bottom:14px}
.ig-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-size:13px;color:#6b4f3a}
.ig-head b{font-size:14px}.ig-head span{font-size:12px;color:#a98a6d}
.ig-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.ig-grid button{aspect-ratio:1;border-radius:12px;overflow:hidden;background:#efe2cc;border:0;padding:0}
.ig-grid img{width:100%;height:100%;object-fit:cover;display:block}
.ig-more{display:block;margin:4px auto 6px;border-radius:999px;padding:8px 20px;background:#fffaf2;border:1px solid #e8d5b8;color:#6b4f3a;font-size:13px;font-weight:700}
.ig-end{text-align:center;color:#b39a7d;font-size:11px;margin:4px 0 2px}
.chat-cal{padding:16px;margin:8px 0 4px;border-radius:20px;overflow:visible;border:1px solid rgba(140,90,40,.12);box-shadow:0 6px 20px rgba(140,90,40,.1);background:#fff5e6 url("./art/paper.png") repeat;background-size:110px auto}
.chat-cal .between{margin:0 0 10px;min-height:56px;background-size:cover!important;background-position:center 30%!important;border-radius:12px}
.chat-cal.cal-spring .between{background-image:url("./art/cal-spring.jpg")!important}
.chat-cal.cal-summer .between{background-image:url("./art/picnic-watercolor.jpg")!important}
.chat-cal.cal-autumn .between{background-image:url("./art/rooms/autumn.jpg")!important}
.chat-cal.cal-winter .between{background-image:url("./art/cal-winter.jpg")!important}
.chat-cal .between b{background:#fff7e7ed;border-radius:999px;padding:4px 16px;font-size:15px;font-weight:700;transform:none}
.chat-cal .grid{margin:0 0 6px;gap:4px}
.chat-cal .grid button{min-height:40px;font-size:15px;font-weight:400;color:#5a4030}
.chat-cal .grid button.selected{color:#862915;font-weight:800}
.chat-cal .grid small{border-bottom:1px solid rgba(140,90,40,.14);padding-bottom:6px}
.chat-cal-legend{display:flex;align-items:center;gap:8px;margin:0;padding-top:10px;border-top:1px dashed #d8af88;font-size:12px;color:#8a6a4f}
.chat-cal-legend small{display:flex;align-items:center;gap:5px;flex:1;font-size:12px;color:#8a6a4f}
.chat-cal-legend button{border-radius:999px;padding:6px 12px;background:#fffaf2;border:1px solid #e8d5b8;color:#6b4f3a;font-size:12px;font-weight:700}
.chat-cal-legend .cal-today-btn{background:#b94f40;color:#fff;border-color:#b94f40}
.day-bar{flex:none;display:flex;align-items:center;justify-content:space-between;gap:6px;padding:8px 10px;background:#fff3df;border-bottom:1px solid rgba(140,90,40,.1)}.day-bar b{font-size:13px;color:#6b4f3a}
.day-bar button{border:0;background:#fffaf2;color:#8a5a2b;border-radius:999px;padding:5px 9px;font-size:12px;font-weight:700}.day-bar button:disabled{opacity:.4}.day-bar .ds-latest{background:#b94f40;color:#fff}
.swipe-item{overflow:hidden;margin:12px 0;border-radius:20px}
.swipe-track{display:flex;align-items:center;width:calc(100% + 84px);transition:transform .22s ease;touch-action:pan-y;user-select:none;-webkit-user-select:none}.swipe-track.dragging{transition:none}
.swipe-time{width:84px;flex:none;text-align:center;font-size:12px;font-weight:700;color:#a98a6d;pointer-events:none}
.swipe-item .row{margin:0;flex:1;min-width:0}
.empty-day{text-align:center;color:#b39a7d;margin-top:60px;font-size:14px}.more-hint{text-align:center;color:#a98a6d;font-size:12px;margin:8px 0}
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
.new-below{position:absolute;right:20px;bottom:150px;z-index:5;background:#b94f40;color:#fff;border:0;border-radius:999px;padding:8px 14px;font-weight:800;box-shadow:0 6px 16px rgba(185,79,64,.35)}.failed{flex:none;display:flex;gap:10px;align-items:center;padding:8px 20px;color:#b94f40;font-size:13px}.failed button{background:#fffaf2;border:1px solid #e8b4a6;border-radius:999px;padding:5px 12px;color:#b94f40;font-weight:800}.hold{touch-action:none;user-select:none;-webkit-user-select:none}.voice-btn{background:none;border:0;font-size:16px;color:inherit;padding:4px 8px}
</style>
