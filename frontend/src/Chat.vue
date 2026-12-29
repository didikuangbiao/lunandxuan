<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { Image as Photo } from "lucide-vue-next";
import Sketch from "./Sketch.vue";
import { dayOf, grid, shift } from "./date";
import { useHome } from "./store";
import { navReserve, keyboardOpen } from "./viewport";
import { ChatSync } from "./chatSync";
import { RecorderSession } from "./recorderSession";
import { HistoryDurations, VoiceTimer, resolveDurationMs, voiceBars, voiceLabel, voiceSeconds, voiceWidth } from "./voiceDuration";
import { buildChatForm, ChatSender, type Snap } from "./chatSend";
import { beijingDay, mergeImagePage } from "./chatSearch";
const home = useHome();
const s = home.state!;
const peer = s.users.find((u: any) => u.id !== s.me);
type Msg = { id: number; uid: number; kind: string; body: string; created: number; duration_ms?: number | null };
// Live latest chat and a specific historical day keep completely separate
// ChatSync stores so sends/polls never mix rows or cursors between them.
const syncState = new ChatSync();
const daySync = new ChatSync();
const msgs = ref<Msg[]>([]);
const preview = ref(0);
const hasMore = ref(false);
const activeSync = () => viewingDay.value ? daySync : syncState;
function publish(){
  const src = activeSync();
  for (const m of src.msgs)
    if (m.kind === "voice" && m.duration_ms == null) {
      const cached = historyDurations.cached(m.id);
      if (cached !== null) m.duration_ms = cached;
    }
  msgs.value=[...src.msgs]; hasMore.value=src.historyHasMore;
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
const THEME_IDS=new Set(THEMES.map(([id])=>id));
const savedTheme = ref(THEME_IDS.has(s.chatTheme?.theme||"") ? s.chatTheme!.theme
  : localStorage.getItem("chat-theme-"+s.me) || "A");
const themeRev = ref(s.chatTheme?.rev || 0);
const previewTheme = ref("");
const theme = () => previewTheme.value || savedTheme.value;
const showThemes = ref(false);
const themeMsg = ref("");
const savingTheme = ref(false);
const themePanel = ref<HTMLElement>();
const capsuleBtn = ref<HTMLElement>();
let themeReturnFocus: HTMLElement | null = null;
// Apply a saved theme learned from the server (own save, another
// device of the same account, or a state sync). Monotonic rev makes
// late/stale responses harmless. While the appearance panel is open
// the preview is left untouched; cancelling then reveals the newest
// saved theme instead of the one from when the panel opened.
function applySavedTheme(next: string, rev: number){
  if (stopped || !THEME_IDS.has(next) || rev < themeRev.value) return;
  if (rev === themeRev.value && next === savedTheme.value) return;
  const anchor = showThemes.value ? null : captureScrollState();
  savedTheme.value = next; themeRev.value = rev;
  try{ localStorage.setItem("chat-theme-"+s.me, next); }catch{}
  if (anchor) restoreScrollState(anchor);
}
// Same-account sync: App refreshes state every 20s and on
// focus/visibility/online; while chat is open we also pull state
// every 5s so a theme saved on another device lands promptly.
// The store discards late sync responses by revision, and the rev
// guard above discards anything older that still gets through.
// Offline syncs fail quietly in the store and the interval retries.
watch(() => home.state, (state) => {
  if (!state) return;
  if (state.me !== s.me) { // account switched under an open chat
    if (showThemes.value) closeThemes(false);
    emitExit();
    return;
  }
  const remote = state.chatTheme;
  if (remote) applySavedTheme(remote.theme, remote.rev || 0);
});
let themeTimer = 0;
function pullState(){
  if (!stopped && !document.hidden && home.state?.me === s.me && !home.busy)
    void home.sync();
}
function openThemes(){
  if(recording.value || showThemes.value) return;
  themeReturnFocus = document.activeElement as HTMLElement | null;
  previewTheme.value=savedTheme.value; themeMsg.value="";
  showThemes.value=true;
  void nextTick(() => {
    // Focus the selected card (or the panel) so keyboard/screen
    // reader users land inside the dialog, never behind it.
    const panel = themePanel.value;
    (panel?.querySelector<HTMLElement>(".theme-card.sel")
      || panel?.querySelector<HTMLElement>("[data-theme-close]")
      || panel)?.focus();
  });
}
function closeThemes(restoreFocus = true){
  if (!showThemes.value) return;
  showThemes.value=false;
  if (restoreFocus) void nextTick(() => {
    const target = themeReturnFocus?.isConnected ? themeReturnFocus : capsuleBtn.value;
    target?.focus();
  });
  themeReturnFocus = null;
  // Messages that arrived behind the panel only become read now,
  // and only if they are actually visible (markRead re-checks).
  void nextTick(() => { void markRead(); });
}
function cancelThemes(){
  if (savingTheme.value) return;
  const anchor = captureScrollState();
  previewTheme.value=""; themeMsg.value="";
  closeThemes();
  restoreScrollState(anchor); // layout reverts to the saved theme
}
function pickTheme(id: string){
  if (savingTheme.value || previewTheme.value === id) return;
  const anchor = captureScrollState();
  previewTheme.value = id;
  restoreScrollState(anchor);
}
async function useTheme(){
  if (savingTheme.value) return;
  const pick=previewTheme.value||savedTheme.value;
  const anchor = captureScrollState();
  savingTheme.value = true;
  try{
    const r=await fetch("/api/chat/theme",{method:"PUT",credentials:"include",headers:{"Content-Type":"application/json","X-Home":"1"},body:JSON.stringify({theme:pick})});
    if(!r.ok) throw new Error();
    const d=await r.json();
    if (stopped || home.state?.me !== s.me) return;
    // A newer save from another device may have landed while this
    // request was in flight: keep the newest saved theme (rev
    // guard), close onto it rather than overwriting it.
    applySavedTheme(d.theme, d.rev || 0);
    home.state.chatTheme = {theme:savedTheme.value, rev:themeRev.value};
    previewTheme.value=""; themeMsg.value="";
    closeThemes();
    restoreScrollState(anchor);
  }catch{ themeMsg.value="未同步，请重试"; }
  finally{ savingTheme.value = false; }
}
// Dialog keyboard handling: Esc cancels; Tab is trapped inside the
// panel so focus can never wander to the inert background.
function onThemeKeydown(e: KeyboardEvent){
  if (!showThemes.value) {
    if (["ArrowUp","ArrowDown","PageUp","PageDown","Home","End"].includes(e.key))
      cancelRestore();
    return;
  }
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelThemes(); return; }
  if (e.key !== "Tab") return;
  const panel = themePanel.value;
  if (!panel) return;
  const focusables = [...panel.querySelectorAll<HTMLElement>(
    "button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex='-1'])",
  )].filter((el) => el.getClientRects().length > 0 || el === document.activeElement);
  if (!focusables.length) { e.preventDefault(); panel.focus(); return; }
  const first = focusables[0], last = focusables[focusables.length - 1];
  const active = document.activeElement as HTMLElement | null;
  if (e.shiftKey && (active === first || !panel.contains(active))) {
    e.preventDefault(); last.focus();
  } else if (!e.shiftKey && (active === last || !panel.contains(active))) {
    e.preventDefault(); first.focus();
  }
}
// While the panel is open the background (chat + bottom nav) is
// inert: no clicks, no focus, no screen-reader traversal. The
// overlay itself is teleported to body above the nav (z 80).
watch(showThemes, (open) => {
  const nav = document.querySelector("body > nav") as HTMLElement | null;
  for (const el of [root.value, nav]) {
    if (!el) continue;
    if (open) el.setAttribute("inert", ""); else el.removeAttribute("inert");
  }
  document.body.classList.toggle("chat-theme-open", open);
});
const picker = ref<HTMLInputElement>();
const voiceMode = ref(false);
const box = ref<HTMLElement>();
const stickers = ["bear-happy","bear-hug","bear-kiss","bear-dance","bunny-happy","bunny-hug","bunny-kiss","bunny-dance","bear-heart","bunny-heart","bear-thumb","bunny-thumb"];
const stickerUrl = (n: string) => new URL(`./art/characters/${n}.png`, import.meta.url).href;
let timer = 0;
let dayTimer = 0;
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
  const controls = [...el.parentElement?.querySelectorAll<HTMLElement>(".chat-back,.search-btn,.capsule") || []]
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
  // A message behind the appearance panel (or the image preview)
  // has not been seen, however near the bottom the list sits.
  if (stopped || document.hidden || showThemes.value || showSearch.value || preview.value
      || !box.value || !msgs.value.length) return;
  // Submit only after rendering, from the real visible position, and
  // re-validate the component is still alive, foregrounded and
  // uncovered: the panel may have opened during the wait.
  await nextTick();
  await new Promise((r) => requestAnimationFrame(r));
  if (stopped || document.hidden || showThemes.value || preview.value) return;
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
  if (loading || stopped || viewingDay.value || !initialized || !syncState.historyHasMore || !msgs.value.length) return;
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
  if (!viewingDay.value && el.scrollTop < 80) void loadOlder();
  if (viewingDay.value && dayMore.value && el.scrollHeight - el.scrollTop - el.clientHeight < 100) void loadDayMore();
  if (!viewingDay.value && nearBottom()) { newBelow.value=0; void markRead(); }
}
async function jumpLatest(){ newBelow.value=0; await scroll(); await markRead(); }
function scroll() {
  return nextTick(() => { if (!stopped && box.value) box.value.scrollTop = box.value.scrollHeight; });
}
// --- Scroll position across layout changes ---
// Theme switches (thicker borders, different bubble padding),
// keyboard open/close and remote theme sync all change row heights.
// Capture either "stuck to bottom" or the first visible message and
// its offset from the list top, then restore after layout settles
// so the reader never loses their place or sees the last message
// clipped by the input bar.
type ScrollState = { wasBottom: boolean; id: number; offset: number; scrollTop: number };
function captureScrollState(): ScrollState | null {
  const el = box.value;
  if (!el || !el.isConnected) return null;
  if (nearBottom()) return { wasBottom: true, id: 0, offset: 0, scrollTop: el.scrollTop };
  const view = el.getBoundingClientRect();
  for (const row of el.querySelectorAll<HTMLElement>(".row[data-id]")) {
    const r = row.getBoundingClientRect();
    if (r.bottom > view.top && r.top < view.bottom)
      return { wasBottom: false, id: Number(row.dataset.id) || 0,
        offset: r.top - view.top, scrollTop: el.scrollTop };
  }
  return { wasBottom: false, id: 0, offset: 0, scrollTop: el.scrollTop };
}
let restoreSeq = 0;
// A real user scroll gesture cancels any pending restore: their
// position wins over the anchor.
function cancelRestore(){ restoreSeq++; }
function restoreScrollState(state: ScrollState | null) {
  if (!state) return;
  const seq = ++restoreSeq;
  let expected = state.scrollTop;
  const apply = () => {
    const el = box.value;
    if (stopped || seq !== restoreSeq || !el || !el.isConnected) return;
    // Layout changes alone do not move scrollTop (beyond small
    // anchoring nudges); a real change means the user (or a newer
    // follow-scroll) took over, and their position wins. Without
    // this, a restore captured on mount would yank a reader who
    // immediately scrolled up back to the bottom.
    if (Math.abs(el.scrollTop - expected) > 4) { restoreSeq++; return; }
    measureChrome(); // capsule/footer size may change with the theme
    if (state.wasBottom) {
      el.scrollTop = el.scrollHeight;
    } else if (state.id) {
      const row = el.querySelector<HTMLElement>(`.row[data-id="${state.id}"]`);
      if (!row) return;
      const view = el.getBoundingClientRect();
      el.scrollTop += (row.getBoundingClientRect().top - view.top) - state.offset;
    } else return;
    expected = el.scrollTop;
  };
  // Layout settles in stages (theme CSS, measured chrome padding,
  // image/voice rows): re-apply over a short window. Browser scroll
  // anchoring may also nudge scrollTop between passes; the anchor
  // offset, not the raw scrollTop, is the invariant.
  void nextTick(() => requestAnimationFrame(() => {
    apply();
    requestAnimationFrame(apply);
    for (const delay of [60, 180, 400]) window.setTimeout(apply, delay);
  }));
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
  (id, ms) => { if (!stopped && activeSync().setDuration(id, ms)) publish(); },
);
let voiceObserver: IntersectionObserver | null = null;
const observedRows = new WeakSet<Element>();
function scanVoiceRows() {
  if (stopped || !box.value || typeof IntersectionObserver === "undefined") return;
  voiceObserver ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const id = Number((entry.target as HTMLElement).dataset.id) || 0;
      if (!id) continue;
      const msg = activeSync().msgs.find((m) => m.id === id);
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
// Visual-viewport box, mirrored onto the teleported theme overlay
// so its action bar stays above the software keyboard.
const vvBox = ref<{ height: number; top: number } | null>(null);
// Measured floating-control / footer occupation: the list top
// padding and the new-message pill clear the real controls of
// whichever theme is active, not a hard-coded guess.
const topClear = ref(64);
const footerH = ref(72);
let maxVvHeight = 0;
let navHeight = 0;
let transitioning = false;
let settleTimer = 0;
let raf = 0;
let savedScrollY = 0;
function navTop() {
  const nav = document.querySelector("body > nav");
  return nav ? nav.getBoundingClientRect().top : null;
}
function measureChrome() {
  const el = root.value;
  if (!el) return;
  const chatTop = el.getBoundingClientRect().top;
  const controls = el.querySelectorAll<HTMLElement>(".chat-back,.search-btn,.capsule");
  let clear = 0;
  for (const c of controls)
    clear = Math.max(clear, c.getBoundingClientRect().bottom - chatTop);
  if (clear > 0) topClear.value = Math.ceil(clear) + 12;
  const footer = el.querySelector<HTMLElement>("footer");
  if (footer) footerH.value = Math.ceil(footer.getBoundingClientRect().height);
}
function applyViewport() {
  raf = 0;
  const el = root.value;
  if (!el) return;
  // Only height changes here. Keep scrollTop for history, or follow the
  // bottom before the next paint. Delayed restores race the next resize.
  const list = box.value;
  const pinned = list && list.scrollHeight - list.clientHeight - list.scrollTop <= 3;
  const vv = window.visualViewport;
  const height = vv?.height || window.innerHeight;
  const top = Math.max(0, vv?.offsetTop || 0);
  const focused = el.querySelector("footer input:focus");
  maxVvHeight = Math.max(maxVvHeight, height);
  const shrink = maxVvHeight - height;
  // Start giving up nav space on the first keyboard frame. Crossing
  // the 120px detection threshold must never move the composer down.
  transitioning = shrink > 1 && (!!focused || transitioning || keyboardOpen(maxVvHeight, height));
  document.body.classList.toggle("chat-kb", transitioning);
  if (!transitioning) {
    navHeight = navReserve(window.innerHeight, navTop());
    if (!focused) maxVvHeight = height;
  }
  reserve.value = Math.max(0, navHeight - (transitioning ? shrink : 0));
  el.style.height = height + "px";
  el.style.top = top + "px";
  vvBox.value = { height, top };
  measureChrome();
  if (pinned) void nextTick(() => {
    if (list.isConnected && !viewingDay.value) list.scrollTop = list.scrollHeight;
  });
}
function scheduleViewport() {
  if (!raf) raf = requestAnimationFrame(applyViewport);
  // Safari can finish panning after its last resize/blur notification.
  clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => {
    if (stopped) return;
    const h = window.visualViewport?.height || window.innerHeight;
    if (!keyboardOpen(maxVvHeight, h) && !root.value?.querySelector("footer input:focus")) {
      maxVvHeight = h;
    }
    if (!raf) raf = requestAnimationFrame(applyViewport);
  }, 350);
}
function focusComposer() {
  showEmoji.value = false;
  scheduleViewport();
}
watch([showEmoji, voiceMode], () => {
  const anchor = captureScrollState();
  if (anchor?.wasBottom && !viewingDay.value) void nextTick(() => {
    if (box.value) box.value.scrollTop = box.value.scrollHeight;
  });
  scheduleViewport();
});
function onVisible() {
  refreshToday();
  if (document.visibilityState === "visible") scheduleViewport();
}
function onOrient() {
  maxVvHeight = 0; // re-baseline after rotation
  scheduleViewport();
}
// Delivering (POST) never touches either message list directly: a sent message
// only appears once the latest list refresh succeeds, keeping day history intact.
const listRefreshNeeded = ref(false);
const postedMsgs = new Map<string, Msg>();
const sender = new ChatSender(async (snap) => {
  try {
    const r = await fetch("/api/chat", { method: "POST", credentials: "include",
      headers: { "X-Home": "1" }, body: buildChatForm(snap) });
    if (!r.ok) return false;
    postedMsgs.set(snap.id, (await r.json()) as Msg);
    return true;
  } catch { return false; }
});
// Catch up live chat via contiguous incremental `after` sync: own message is
// visible via applySent without moving syncCursor past unsynced peer messages.
// On failure nothing in daySync/viewingDay is touched, so history stays intact.
async function syncLatestNow(): Promise<boolean> {
  try {
    const limit = 50;
    let batches = 0;
    let list: Msg[] = [];
    do {
      const r = await fetch(`/api/chat?after=${syncState.syncCursor}&limit=${limit}`, { credentials: "include" });
      if (!r.ok || stopped) return false;
      const data = await r.json();
      if (stopped) return false;
      list = data.messages || [];
      syncState.applyIncremental(list);
    } while (list.length === limit && ++batches < 20);
    viewingDay.value = "";
    dayMore.value = false;
    openTimeId.value = 0;
    daySync.applyDay([], false);
    initialized = true;
    publish();
    newBelow.value = 0;
    await scroll();
    await markRead();
    return true;
  } catch { return false; }
}
// Shared post-send / post-retry success handler (text, image, voice, sticker).
async function attemptSnap(snap: Snap, isRetry: boolean) {
  const res = await sender.submit(snap);
  if (stopped || res === "busy") return;
  if (res === "failed") {
    if (!failed.value.some((f) => f.id === snap.id)) failed.value.push(snap);
    home.toast(isRetry ? "还是没发出去，检查网络" : "没发出去，点重试");
    return;
  }
  // POST already succeeded: remove from retry queue first so it can never re-POST.
  failed.value = failed.value.filter((f) => f.id !== snap.id);
  const own = postedMsgs.get(snap.id);
  postedMsgs.delete(snap.id);
  if (own) {
    syncState.applySent(own); // visible in live store without jumping syncCursor
    if (!viewingDay.value) publish();
  }
  const refreshed = await syncLatestNow();
  if (stopped) return;
  if (refreshed) listRefreshNeeded.value = false;
  else {
    listRefreshNeeded.value = true; // keep original day rows; offer GET-only refresh
    home.toast("消息已发出，刷新列表失败，点下方提示刷新");
  }
}
async function retryListRefresh() {
  const ok = await syncLatestNow();
  if (stopped) return;
  if (ok) listRefreshNeeded.value = false;
  else home.toast("还是没刷新出来，稍后再试");
}
async function send(kind="text", body=text.value, file?:File, duration_ms?:number){
  const snap:Snap={kind,body,file,id:crypto.randomUUID(),duration_ms};
  if(kind==="text"){ if(!body.trim()) return; if(text.value===body) text.value=""; }
  showEmoji.value=false;
  await attemptSnap(snap, false);
}
async function retry(i:number){
  const snap=failed.value[i]; if(!snap) return;
  await attemptSnap(snap, true);
}
function onEnter(e:KeyboardEvent){ if(e.isComposing||(e as any).keyCode===229) return; void send(); }
function onFile(e:Event){ const f=(e.target as HTMLInputElement).files?.[0]; (e.target as HTMLInputElement).value=""; if(f) void send("image","",f); }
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
    // Recorder.vue), then verify real header bytes on stop.
    const pref=["audio/mp4","audio/webm","audio/ogg"]
      .find(m=>MediaRecorder.isTypeSupported(m));
    chunks=[];
    rec=pref?new MediaRecorder(stream,{mimeType:pref}):new MediaRecorder(stream);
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
      const parts=chunks; chunks=[];
      if(recCancelled||!parts.length) return;
      void (async()=>{
        const raw=new Blob(parts);
        const h=new Uint8Array(await raw.slice(0,12).arrayBuffer());
        const webm=h[0]===0x1a&&h[1]===0x45&&h[2]===0xdf&&h[3]===0xa3;
        const mp4=String.fromCharCode(h[4],h[5],h[6],h[7])==="ftyp";
        const fallback=(raw.type||pref||"").split(";")[0];
        const mime=webm?"audio/webm":mp4?"audio/mp4":(fallback==="audio/webm"||fallback==="audio/mp4"?fallback:"audio/webm");
        if(stopped) return;
        await send("voice","",new File([raw],"v",{type:mime}),durationMs);
      })();
    };
    rec.start();
  }catch{ releaseMic(); home.toast("麦克风没打开，检查权限"); }
  finally{ starting=false; }
}
function recMove(e:PointerEvent){ cancelHint.value=recStartY-e.clientY>70; recCancelled=cancelHint.value; }
function recUp(){ recSession.invalidate(); if(rec) rec.stop(); }
function recCancel(){ recSession.invalidate(); recCancelled=true; if(rec) rec.stop(); }
function onHide(){
  if(stopped) return;
  if(document.hidden){ recCancel(); stopVoice(); }
  else { refreshToday(); void load(); pullState(); void markRead(); } // foreground: messages + theme + date catch up
}
function onOnline(){ pullState(); void load(); }
function onWindowFocus(){ refreshToday(); pullState(); }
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
    if(msg?.duration_ms==null&&activeSync().setDuration(id,playTotalMs)) publish();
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
const fmt = (t: number) => {
  const d = new Date(t * 1000), now = new Date();
  const hm = d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return `今天 ${hm}`;
  if (diff === 1) return `昨天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
};
const fmtClock = (t: number) => new Date(t * 1000).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
const gap = (i: number) => i === 0 || msgs.value[i].created - msgs.value[i-1].created > 300;
// Visual grouping only: same sender with no time divider between rows.
const isCont = (i: number) => i > 0 && !gap(i) && msgs.value[i].uid === msgs.value[i-1].uid;

// --- Find chat history by day (Beijing date, matching server zone) ---
const todayStr = ref(beijingDay());
function refreshToday() {
  const d = beijingDay();
  if (d !== todayStr.value) todayStr.value = d; // only updates today; never moves viewingDay
}
const showSearch = ref(false);
const findTab = ref<"day" | "image">("day");
const imgItems = ref<Msg[]>([]);
const imgHasMore = ref(false);
const imgBusy = ref(false);
const imgMoreBusy = ref(false);
const imgError = ref(false);
const imgCursor = ref<{ created: number; id: number } | null>(null);
let imgGen = 0; // generation token: a fresh load invalidates all older responses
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
  if (stopped) return;
  if (append && (imgMoreBusy.value || !imgHasMore.value)) return;
  // Fresh reloads are never dropped by an older in-flight request: they take over.
  const gen = append ? imgGen : ++imgGen;
  if (append) imgMoreBusy.value = true;
  else { imgBusy.value = true; imgError.value = false; }
  try {
    const c = append ? imgCursor.value : null;
    const qs = c ? `&before=${c.created}&before_id=${c.id}` : "";
    const r = await fetch(`/api/chat/images?limit=90${qs}`, { credentials: "include" });
    if (!r.ok) throw new Error("http " + r.status);
    const data = await r.json();
    if (stopped || gen !== imgGen) return; // stale response: discard
    const merged = mergeImagePage({ items: imgItems.value, cursor: imgCursor.value },
      (data.messages || []) as Msg[], !!data.has_more, append);
    imgItems.value = merged.items as Msg[];
    imgCursor.value = merged.cursor;
    imgHasMore.value = merged.hasMore;
    imgError.value = false;
  } catch {
    if (stopped || gen !== imgGen) return;
    if (append) home.toast("图片加载失败，请重试");
    else imgError.value = true;
  } finally {
    if (append) imgMoreBusy.value = false;
    else if (gen === imgGen) imgBusy.value = false;
  }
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
const calMonth = ref(todayStr.value.slice(0, 7));
const viewingDay = ref("");
const dayMore = ref(false);
const dayBusy = ref(false);
async function loadDays() {
  try {
    const r = await fetch("/api/chat/days", { credentials: "include" });
    if (r.ok && !stopped) dayList.value = (await r.json()).days || [];
  } catch {}
}
function refreshCurrentTab() {
  if (findTab.value === "image") void loadImages(false);
  else void loadDays();
}
function toggleSearch() {
  if (showSearch.value) { closeSearch(); return; }
  showSearch.value = true;
  showThemes.value && closeThemes(false);
  refreshToday();
  calMonth.value = (viewingDay.value || todayStr.value).slice(0, 7);
  refreshCurrentTab();
}
function closeSearch() {
  if (!showSearch.value) return;
  showSearch.value = false;
  void nextTick(() => { void markRead(); });
}
function shiftCalMonth(n: number) {
  calMonth.value = shift(calMonth.value + "-01", n).slice(0, 7);
}
function pickCalDay(d: string | null | undefined) {
  if (!d || d > todayStr.value) return;
  void jumpDay(d);
}
function goToday() {
  refreshToday();
  calMonth.value = todayStr.value.slice(0, 7);
  void jumpDay(todayStr.value);
}
let daySeq = 0;
async function jumpDay(dayStr: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayStr)) return;
  const seq = ++daySeq;
  dayBusy.value = true;
  try {
    const r = await fetch(`/api/chat?day=${encodeURIComponent(dayStr)}&limit=50`, { credentials: "include" });
    if (!r.ok || stopped || seq !== daySeq) { if (!stopped && seq === daySeq) home.toast("没查到，稍后再试"); return; }
    const data = await r.json();
    if (stopped || seq !== daySeq) return;
    viewingDay.value = dayStr;
    showSearch.value = false;
    openTimeId.value = 0;
    daySync.applyDay(data.messages || [], !!data.has_more);
    dayMore.value = !!data.day_more;
    publish();
    await nextTick();
    if (!stopped && box.value && viewingDay.value === dayStr) box.value.scrollTop = 0;
  } catch { if (!stopped && seq === daySeq) home.toast("网络不好，稍后再试"); }
  finally { if (seq === daySeq) dayBusy.value = false; }
}
function shiftDay(n: number) {
  const base = viewingDay.value || todayStr.value;
  const next = new Date(Date.parse(base + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
  void jumpDay(next);
}
let dayMoreLoading = false;
async function loadDayMore() {
  if (dayMoreLoading || stopped || !viewingDay.value || !dayMore.value || !daySync.msgs.length) return;
  const day = viewingDay.value;
  // Cursor always comes from daySync (day-only rows), never from today's message ids.
  const lastId = daySync.msgs[daySync.msgs.length - 1].id;
  dayMoreLoading = true;
  try {
    const r = await fetch(`/api/chat?day=${encodeURIComponent(day)}&after=${lastId}&limit=50`, { credentials: "include" });
    if (!r.ok || stopped || viewingDay.value !== day) return;
    const data = await r.json();
    if (stopped || viewingDay.value !== day) return;
    daySync.applyMore(data.messages || []);
    dayMore.value = !!data.day_more;
    publish();
  } catch {} finally { dayMoreLoading = false; }
}
async function backToLatest() {
  if (dayBusy.value) return;
  dayBusy.value = true;
  try {
    const ok = await syncLatestNow();
    if (stopped) return;
    if (ok) listRefreshNeeded.value = false;
    else home.toast("刷新失败，请稍后再试");
  } finally { dayBusy.value = false; }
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
  themeTimer = window.setInterval(pullState, 5000);
  dayTimer = window.setInterval(refreshToday, 15000);
  document.addEventListener("visibilitychange", onHide);
  document.addEventListener("keydown", onThemeKeydown, true);
  window.addEventListener("online", onOnline);
  window.addEventListener("focus", onWindowFocus);
  savedScrollY = window.scrollY;
  document.documentElement.classList.add("chat-locked");
  nextTick(applyViewport);
  window.visualViewport?.addEventListener("resize", scheduleViewport);
  window.visualViewport?.addEventListener("scroll", scheduleViewport);
  window.addEventListener("resize", scheduleViewport);
  window.addEventListener("orientationchange", onOrient);
  document.addEventListener("visibilitychange", onVisible);
});
onUnmounted(() => {
  stopped=true; ctrl?.abort(); clearInterval(timer); clearInterval(themeTimer); clearInterval(dayTimer);
  recCancel(); releaseMic(); stopVoice();
  historyDurations.dispose(); voiceObserver?.disconnect(); voiceObserver=null;
  document.removeEventListener("visibilitychange", onHide);
  document.removeEventListener("keydown", onThemeKeydown, true);
  window.removeEventListener("online", onOnline);
  window.removeEventListener("focus", onWindowFocus);
  // Never leave the background inert or scroll-locked behind us.
  document.querySelector("body > nav")?.removeAttribute("inert");
  document.body.classList.remove("chat-theme-open");
  if (raf) cancelAnimationFrame(raf);
  clearTimeout(settleTimer);
  document.documentElement.classList.remove("chat-locked");
  window.visualViewport?.removeEventListener("resize", scheduleViewport);
  window.visualViewport?.removeEventListener("scroll", scheduleViewport);
  window.removeEventListener("resize", scheduleViewport);
  window.removeEventListener("orientationchange", onOrient);
  document.removeEventListener("visibilitychange", onVisible);
  document.body.classList.remove("chat-kb");
  window.scrollTo(0, savedScrollY);
});
const emit = defineEmits(["exit","previewSkin"]);
watch(previewTheme, id => emit("previewSkin", id));
function emitExit(){ emit("exit"); }
</script>
<template>
  <div ref="root" class="chat" :data-theme="theme()" :style="{ '--chat-reserve': reserve + 'px', '--chat-top-clear': topClear + 'px', '--chat-footer-h': footerH + 'px' }">
    <header class="chat-top">
      <button type="button" class="chat-back" aria-label="返回" @click="$emit('exit')"><span class="chat-back-inner" aria-hidden="true">‹</span></button>
      <button ref="capsuleBtn" type="button" class="capsule" aria-haspopup="dialog" :aria-expanded="showThemes" @click="openThemes" :aria-label="`${peer?.name || ''}，切换外观`" :title="peer?.name || ''">
        <span class="capsule-inner"><b class="capsule-name">{{ peer?.name }}</b><small v-if="viewingDay">{{ viewingDay.slice(5) }} 按天查看</small></span>
      </button>
      <div class="chat-top-right"><span class="moon" aria-hidden="true"></span><button type="button" class="search-btn" aria-label="查找聊天记录" :aria-expanded="showSearch" @click="toggleSearch"><span class="search-btn-inner" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 21 21" /></svg></span></button></div>
    </header>
    <div v-if="showSearch" class="chat-cal-wrap" role="region" aria-label="查找聊天记录">
      <div class="find-tabs">
        <button :class="{ on: findTab === 'day' }" @click="switchFindTab('day')">按日期</button>
        <button :class="{ on: findTab === 'image' }" @click="switchFindTab('image')">按图片</button>
        <button class="find-close" @click="closeSearch">收起</button>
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
          <button class="cal-today-btn" :disabled="dayBusy" @click="goToday">回到今天</button>
        </div>
      </section>
      <div v-else class="img-find">
        <div v-if="imgError" class="img-error" role="alert"><span>加载图片失败，请检查网络</span><button type="button" class="ig-retry" @click="loadImages(false)">重试</button></div>
        <div v-else-if="!imgGroups.length && !imgBusy" class="img-empty">还没有发过图片，发一张试试吧</div>
        <div v-for="g in imgGroups" :key="g.day" class="img-group">
          <div class="ig-head" @click="jumpDay(g.day)"><b>{{ g.day }}</b><span>{{ g.items.length }} 张 ›</span></div>
          <div class="ig-grid">
            <button v-for="m in g.items" :key="m.id" @click="preview = m.id">
              <img :src="`/api/chat/${m.id}/media`" :alt="g.day + ' 的图片'" loading="lazy" />
            </button>
          </div>
        </div>
        <button v-if="imgHasMore" class="ig-more" :disabled="imgBusy || imgMoreBusy" @click="loadImages(true)">{{ imgMoreBusy ? "加载中…" : "加载更早的图片" }}</button>
        <p v-else-if="imgGroups.length" class="ig-end">已经到底啦 · 点日期可查看当天聊天</p>
      </div>
    </div>
    <div v-if="viewingDay" class="day-bar">
      <button @click="shiftDay(-1)">‹ 前一天</button>
      <b>{{ viewingDay }}</b>
      <button :disabled="viewingDay >= todayStr" @click="shiftDay(1)">后一天 ›</button>
      <button class="ds-latest" @click="backToLatest">回到最新</button>
    </div>
    <div ref="box" class="msgs" :class="{ 'msgs-sub': viewingDay }" @scroll="onScroll" @wheel.passive="cancelRestore" @touchmove.passive="cancelRestore" @click="msgsClick">
      <template v-for="(m, i) in msgs" :key="m.id">
        <p v-if="gap(i)" class="time">{{ fmt(m.created) }}</p>
        <div class="swipe-item" :class="{ 'group-first': !isCont(i) }">
          <div class="swipe-track" :class="{ dragging: dragId === m.id }" :style="{ transform: `translateX(${trackX(m.id)}px)` }"
            @pointerdown="swDown($event, m.id)" @pointermove="swMove($event, m.id)" @pointerup="swUp($event, m.id)" @pointercancel="swCancel(m.id)"
            @click.capture="rowClickCap($event, m.id)">
            <span class="swipe-time">{{ fmtClock(m.created) }}</span>
            <div class="row" :data-id="m.id" :data-kind="m.kind" :class="{ mine: m.uid === s.me, cont: isCont(i), 'group-first': !isCont(i) }">
              <img class="avatar" :src="stickerUrl(m.uid === 1 ? 'bear-idle' : 'bunny-idle')" alt="" />
              <div class="msg-col">
              <div class="bubble" :class="{ sticker: m.kind === 'sticker', media: m.kind === 'image', voice: m.kind === 'voice', text: m.kind === 'text' }">
                <span class="tape" aria-hidden="true"></span>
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
            </div>
          </div>
        </div>
      </template>
      <p v-if="viewingDay && !msgs.length" class="empty-day">{{ dayBusy ? "查找中…" : "这一天没有聊天记录" }}</p>
      <p v-if="viewingDay && dayMore" class="more-hint" @click="loadDayMore">往下翻还有当天后续消息，点此继续加载</p>
    </div>
    <button v-if="newBelow" class="new-below" @click="jumpLatest">{{ newBelow }} 条新消息 ↓</button>
    <div v-if="listRefreshNeeded" class="list-refresh-bar"><button type="button" class="list-refresh" :disabled="dayBusy" @click="retryListRefresh">消息已发出，点此刷新消息</button></div>
    <div v-if="failed.length" class="failed"><span>有消息没发出去</span><button v-for="(f,i) in failed" :key="f.id" @click="retry(i)">重试{{ failed.length>1 ? i+1 : "" }}</button></div>
    <Teleport to="body"><div v-if="preview" class="chat-preview" @click="preview = 0"><img :src="`/api/chat/${preview}/media`" alt="大图" /></div></Teleport>
    <div v-if="showEmoji" class="panel stickers">
      <button v-for="n in stickers" :key="n" @click="send('sticker', n)"><img :src="stickerUrl(n)" alt="" /></button>
    </div>
    <Teleport to="body">
    <div v-if="showThemes" class="theme-overlay" :data-theme="theme()"
      :style="vvBox ? { top: vvBox.top + 'px', height: vvBox.height + 'px' } : undefined"
      @click.self="cancelThemes">
    <div ref="themePanel" class="theme-panel" role="dialog" aria-modal="true" aria-label="全站外观" tabindex="-1">
      <div class="theme-head"><b>全站外观</b><button type="button" data-theme-close :disabled="savingTheme" @click="cancelThemes" aria-label="关闭">✕</button></div>
      <div class="theme-grid">
        <button v-for="[id,name] in THEMES" :key="id" type="button" class="theme-card" :data-theme="id" :class="{sel:previewTheme===id}" :aria-pressed="previewTheme===id" :disabled="savingTheme" @click="pickTheme(id)">
          <span class="tc-head"><span class="tc-name">{{ name }}</span><i v-if="savedTheme===id" class="tc-cur">当前</i><i v-if="previewTheme===id" class="tc-check" aria-hidden="true">✓</i></span>
          <span class="tc-title"><b>{{ peer?.name }}</b><span class="tc-moon" aria-hidden="true"></span></span>
          <span class="tc-row"><img class="tc-avatar" :src="stickerUrl(peer?.id === 1 ? 'bear-idle' : 'bunny-idle')" alt="" /><em class="tc-peer"><span class="tc-tape" aria-hidden="true"></span>早呀</em></span>
          <span class="tc-row mine"><em class="tc-me"><span class="tc-tape" aria-hidden="true"></span>想你啦</em><img class="tc-avatar" :src="stickerUrl(s.me === 1 ? 'bear-idle' : 'bunny-idle')" alt="" /></span>
          <span class="tc-row mine"><em class="tc-voice"><span class="tc-play" aria-hidden="true">▶</span><span class="tc-wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span><b>3″</b></em></span>
        </button>
      </div>
      <p v-if="themeMsg" class="theme-msg" role="alert">{{ themeMsg }}</p>
      <div class="theme-actions"><button type="button" data-theme-cancel :disabled="savingTheme" @click="cancelThemes">取消</button><button type="button" class="send" data-theme-use :disabled="savingTheme" @click="useTheme">使用</button></div>
    </div>
    </div>
    </Teleport>
    <input ref="picker" type="file" accept="image/*" hidden @change="onFile" />
    <footer>
      <button class="foot-btn" aria-label="语音" @click="recCancel(); voiceMode = !voiceMode"><img class="chat-icon crayon-icon" src="./art/crayon/chat-mic.png" alt="" /><svg class="line-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
      <button v-if="voiceMode" class="hold" @pointerdown.prevent="recDown" @pointermove="recMove" @pointerup="recUp" @pointercancel="recCancel" @contextmenu.prevent>{{ recording ? (cancelHint ? "松开取消" : "松开发送，上滑取消") : "按住说话" }}</button>
      <input v-else v-model="text" placeholder="发消息" @focus="focusComposer" @blur="scheduleViewport" @keydown.enter="onEnter" />
      <button class="foot-btn" aria-label="表情" @click="showEmoji = !showEmoji"><img class="chat-icon crayon-icon" src="./art/crayon/chat-emoji.png" alt="" /><svg class="line-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0"/><circle cx="9" cy="10" r=".6" fill="currentColor"/><circle cx="15" cy="10" r=".6" fill="currentColor"/></svg></button>
      <button v-if="!text" type="button" class="foot-btn photo-btn" aria-label="选择图片" @click="picker?.click()"><Photo :size="23" aria-hidden="true" /></button>
      <button v-else class="send" @mousedown.prevent @click="send()">发送</button>
    </footer>
  </div>
</template>
<style scoped>
.chat{position:fixed;inset:0;z-index:40;height:100dvh;padding-bottom:0;box-sizing:border-box;background:#fcf0dd;display:flex;flex-direction:column;color:#6b4f3a;--chat-col-pad:max(20px,calc((100% - 820px)/2 + 20px))}
/* Floating top controls: the transparent container never takes
   gestures, so messages show and scroll beside the capsule; only the
   back button, search button and the capsule itself are touchable. */
.chat-top{position:absolute;top:0;left:0;right:0;z-index:6;pointer-events:none;background:transparent;border:0;display:grid;grid-template-columns:44px minmax(0,1fr) 76px;align-items:center;box-sizing:border-box;padding:calc(8px + env(safe-area-inset-top)) var(--chat-col-pad) 0}
.chat-back{pointer-events:auto;width:44px;height:44px;padding:0;background:none;border:0;display:grid;place-items:center;color:#8a6a4f}
.chat-back-inner{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;font-size:26px;line-height:1;background:rgba(255,250,242,.85);backdrop-filter:blur(16px) saturate(1.5);-webkit-backdrop-filter:blur(16px) saturate(1.5);box-shadow:0 4px 14px rgba(140,90,40,.14)}
.capsule{pointer-events:auto;justify-self:center;min-width:0;max-width:100%;min-height:44px;padding:3px 0;background:none;border:0;box-sizing:border-box;color:#6b4f3a}
.capsule-inner{height:38px;box-sizing:border-box;display:flex;align-items:center;gap:8px;padding:0 18px;border-radius:999px;background:rgba(255,250,242,.85);backdrop-filter:blur(16px) saturate(1.5);-webkit-backdrop-filter:blur(16px) saturate(1.5);box-shadow:0 4px 14px rgba(140,90,40,.14)}
.capsule-name{font-size:16px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.capsule small{flex:none;color:#a98a6d;font-size:11px;white-space:nowrap}
.chat-top-right{display:flex;align-items:center;justify-content:flex-end;gap:4px;min-width:0}
.search-btn{pointer-events:auto;width:44px;height:44px;padding:0;background:none;border:0;display:grid;place-items:center;color:var(--icon-ink,#8a6a4f)}
.search-btn-inner{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;background:var(--capsule-bg,rgba(255,250,242,.85));box-shadow:0 4px 14px rgba(140,90,40,.14);backdrop-filter:blur(16px) saturate(1.5);-webkit-backdrop-filter:blur(16px) saturate(1.5)}
.search-btn svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
/* List runs full height under the controls; top padding lets the
   earliest message scroll completely clear of them. Wide screens:
   background spans full width, content sits in the 820px column. */
.msgs{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:max(var(--chat-top-clear,64px),calc(64px + env(safe-area-inset-top))) var(--chat-col-pad) 16px;box-sizing:border-box;scrollbar-width:none}.msgs::-webkit-scrollbar{display:none}
.msgs.msgs-sub{padding-top:10px}
.chat-cal-wrap{position:absolute;top:max(var(--chat-top-clear,64px),calc(60px + env(safe-area-inset-top)));left:0;right:0;z-index:10;max-height:calc(100% - 170px);overflow-y:auto;padding:2px 14px 10px;background:var(--panel-bg,#f7e8cf);color:var(--panel-ink,#6b4f3a);border-radius:0 0 20px 20px;box-shadow:0 12px 28px rgba(60,30,10,.18)}
.find-tabs{display:flex;gap:8px;align-items:center;margin:8px 0 4px}
.find-tabs button{border-radius:999px;padding:7px 16px;background:#fffaf2;border:1px solid #e8d5b8;color:#6b4f3a;font-size:13px;font-weight:700}
.find-tabs button.on{background:var(--accent,#b94f40);color:#fff;border-color:var(--accent,#b94f40)}
.find-tabs .find-close{margin-left:auto;background:none;border-color:transparent;color:#a98a6d;padding:6px 8px}
.img-find{background:#fff5e6 url("./art/paper.png") repeat;background-size:110px auto;border-radius:20px;border:1px solid rgba(140,90,40,.12);box-shadow:0 6px 20px rgba(140,90,40,.1);padding:12px 14px;margin:8px 0 4px}
.img-empty{text-align:center;color:#b39a7d;font-size:13px;padding:32px 0}
.img-error{display:flex;align-items:center;justify-content:center;gap:10px;color:#b94f40;font-size:13px;padding:20px 0}
.img-error .ig-retry{border-radius:999px;padding:5px 14px;background:#fffaf2;border:1px solid #e8d5b8;color:#b94f40;font-weight:700;font-size:12px}
.list-refresh-bar{flex:none;display:flex;justify-content:center;padding:6px var(--chat-col-pad);position:relative;z-index:4}
.list-refresh{border-radius:999px;padding:6px 16px;background:#fffaf2;border:1px solid #e8d5b8;color:#b94f40;font-size:12px;font-weight:700;box-shadow:0 4px 12px rgba(140,90,40,.12)}
.img-group{margin-bottom:14px}
.ig-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-size:13px;color:#6b4f3a}
.ig-head b{font-size:14px}.ig-head span{font-size:12px;color:#a98a6d}
.ig-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.ig-grid button{aspect-ratio:1;border-radius:12px;overflow:hidden;background:#efe2cc;border:0;padding:0}
.ig-grid img{width:100%;height:100%;object-fit:cover;display:block}
.ig-more{display:block;margin:4px auto 6px;border-radius:999px;padding:8px 20px;background:#fffaf2;border:1px solid #e8d5b8;color:#6b4f3a;font-size:13px;font-weight:700}
.ig-end{text-align:center;color:#b39a7d;font-size:11px;margin:4px 0 2px}
.chat-cal{padding:16px;margin:8px 0 4px;border-radius:20px;overflow:visible;border:1px solid rgba(140,90,40,.12);box-shadow:0 6px 20px rgba(140,90,40,.1);background:#fff5e6 url("./art/paper.png") repeat;background-size:110px auto;color:#6b4f3a}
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
.chat-cal-legend small{display:flex;align-items:center;gap:6px;flex:1;font-size:12px;color:#8a6a4f}
.chat-cal-legend small .dot4{width:6px;height:6px;border-radius:50%;background:#5b8def;display:inline-block}
.chat-cal-legend button{border-radius:999px;padding:6px 12px;background:#fffaf2;border:1px solid #e8d5b8;color:#6b4f3a;font-size:12px;font-weight:700}
.chat-cal-legend .cal-today-btn{background:#b94f40;color:#fff;border-color:#b94f40}
.day-bar{flex:none;margin-top:max(var(--chat-top-clear,64px),calc(60px + env(safe-area-inset-top)));display:flex;align-items:center;justify-content:space-between;gap:6px;padding:8px 14px;background:var(--panel-bg,#fff3df);border-bottom:1px solid rgba(140,90,40,.1);position:relative;z-index:4}.day-bar b{font-size:13px;color:var(--panel-ink,#6b4f3a)}
.day-bar button{border:0;background:#fffaf2;color:#8a5a2b;border-radius:999px;padding:5px 9px;font-size:12px;font-weight:700}.day-bar button:disabled{opacity:.4}.day-bar .ds-latest{background:var(--accent,#b94f40);color:#fff}
.swipe-item{overflow:hidden;margin:5px 0;border-radius:20px}
.swipe-item.group-first{margin-top:18px}
.swipe-track{display:flex;align-items:center;width:calc(100% + 84px);transition:transform .22s ease;touch-action:pan-y;user-select:none;-webkit-user-select:none}.swipe-track.dragging{transition:none}
.swipe-time{width:84px;flex:none;text-align:center;font-size:12px;font-weight:700;color:var(--time-ink,#a98a6d);pointer-events:none}
.swipe-item .row{margin:0;flex:1;min-width:0}
.empty-day{text-align:center;color:#b39a7d;margin-top:40px;font-size:14px}.more-hint{text-align:center;color:#a98a6d;font-size:12px;margin:8px 0}
.time{text-align:center;color:#b39a7d;font-size:11px;margin:16px 0}
.row{display:flex;gap:10px;margin:12px 0;align-items:flex-start}.row.mine{flex-direction:row-reverse}
.avatar{width:42px;height:42px;border-radius:50%;object-fit:cover;background:#fffaf2;box-shadow:0 4px 12px rgba(140,90,40,.14)}
.bubble{background:#fffaf2;color:#6b4f3a;border-radius:20px;padding:11px 15px;max-width:68%;font-size:15px;line-height:1.5;word-break:break-word;box-shadow:0 6px 18px rgba(140,90,40,.10)}
.mine .bubble{background:linear-gradient(135deg,#f6c9b8,#eeb39e);color:#7a3b2e;border-bottom-right-radius:6px}
.row:not(.mine) .bubble{border-bottom-left-radius:6px}
.bubble.sticker,.bubble.media{background:none!important;padding:0;box-shadow:none}.bubble img{max-width:150px;border-radius:16px;display:block}
.panel{flex:none;background:rgba(255,250,242,.85);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border-top:1px solid rgba(140,90,40,.08);padding:16px var(--chat-col-pad)}
.stickers{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}.stickers button{background:none;border:0}.stickers img{width:64px;height:64px;object-fit:contain}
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
.new-below{position:absolute;right:var(--chat-col-pad);bottom:calc(var(--chat-footer-h,72px) + 16px);z-index:5;background:#b94f40;color:#fff;border:0;border-radius:999px;padding:8px 14px;font-weight:800;box-shadow:0 6px 16px rgba(185,79,64,.35)}.failed{flex:none;display:flex;gap:10px;align-items:center;padding:8px var(--chat-col-pad);color:#b94f40;font-size:13px}.failed button{background:#fffaf2;border:1px solid #e8b4a6;border-radius:999px;padding:5px 12px;color:#b94f40;font-weight:800}.hold{touch-action:none;user-select:none;-webkit-user-select:none}.voice-btn{display:flex;align-items:center;gap:8px;max-width:min(196px,58vw);height:30px;box-sizing:border-box;background:none;border:0;font-size:15px;color:inherit;padding:2px 2px;cursor:pointer}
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
/* ===== six chat themes rework (visual only) =====
   Global style.css pins .chat background, .bubble radius and footer
   background with !important; theme rules below are scoped (higher
   specificity) and use !important only where they must beat those.
   Backgrounds use longhands so a shorthand never resets the image. */
.chat{
  --peer-bg:#fffaf2;--peer-ink:#5d4230;--mine-bg:#f0b09c;--mine-ink:#6e3527;
  --bubble-r:20px;--bubble-shadow:0 5px 16px rgba(140,90,40,.10);--bubble-border:0 solid transparent;
  --capsule-bg:rgba(255,250,242,.88);--capsule-ink:#6b4f3a;--capsule-sub:#a98a6d;
  --footer-bg:rgba(255,251,243,.94);--footer-r:999px;--footer-border:1px solid rgba(140,90,40,.08);
  --footer-shadow:0 8px 24px rgba(140,90,40,.14);--input-bg:#fffaf2;--input-ink:#6b4f3a;
  --time-ink:#b39a7d;--time-bg:transparent;--accent:#b94f40;--icon-ink:#8a6a4f;
  --panel-bg:#fffaf2;--panel-ink:#6b4f3a;
  background-color:#f8ead2 !important;background-image:none !important;
}
/* continuous rhythm: tight inside a group, air between groups */
.chat{bottom:auto;overflow:hidden;overscroll-behavior:none}
.msgs{padding-bottom:14px;overflow-anchor:none}
.chat>.panel{max-height:35%;box-sizing:border-box;overflow-y:auto;overscroll-behavior:contain}
.row{margin:5px 0;align-items:flex-start}
.row.group-first{margin-top:18px}
.time{color:var(--time-ink);background:var(--time-bg);width:fit-content;margin:20px auto 4px;padding:2px 10px;border-radius:999px}
.avatar{flex:none}
.msg-col{display:flex;flex-direction:column;align-items:flex-start;max-width:min(72%,540px);min-width:0}
.row.mine .msg-col{align-items:flex-end}
.bubble{position:relative;max-width:100%;background:var(--peer-bg) !important;color:var(--peer-ink) !important;
  border:var(--bubble-border);border-radius:var(--bubble-r) !important;box-shadow:var(--bubble-shadow)}
.row:not(.mine) .bubble{border-bottom-left-radius:6px !important}
.row.mine .bubble{background:var(--mine-bg) !important;color:var(--mine-ink) !important;border-bottom-right-radius:6px !important}
.bubble.sticker,.bubble.media{background:none !important;border:0;box-shadow:none !important}
.tape,.moon,.line-icon{display:none}
.capsule-inner{background:var(--capsule-bg);color:var(--capsule-ink);position:relative}
.capsule small{color:var(--capsule-sub) !important}
.chat-back{color:var(--icon-ink)}
.chat-back-inner{background:var(--capsule-bg)}
/* floating input bar: no full-width bottom block, page colour runs
   continuously underneath; reserve only lifts it above the nav */
.chat>footer{margin:6px var(--chat-col-pad) calc(8px + var(--chat-reserve,0px));
  padding:8px 10px;border-radius:var(--footer-r);border:var(--footer-border);
  background:var(--footer-bg) !important;box-shadow:var(--footer-shadow);color:var(--input-ink)}
footer input{background:var(--input-bg);color:var(--input-ink);box-shadow:none}
footer input::placeholder{color:var(--capsule-sub)}
.hold{background:var(--input-bg) !important;color:var(--input-ink) !important;box-shadow:none}
.foot-btn{display:grid;place-items:center;width:40px;height:40px;flex:none;color:var(--icon-ink);border-radius:50%}
.line-icon{width:25px;height:25px}
.send{background:var(--accent) !important}
.panel{background:var(--panel-bg);color:var(--panel-ink);margin:0 var(--chat-col-pad);border-radius:20px;border:var(--footer-border)}
.theme-panel{background:var(--panel-bg);color:var(--panel-ink);padding-bottom:calc(92px + env(safe-area-inset-bottom))}
@media(min-width:700px){.theme-panel{padding-bottom:18px}}
.voice-icon{display:grid;place-items:center;flex:none}

/* --- A 奶油纸: cream paper, pink mine, crayon icons, soft shadows --- */
.chat[data-theme="A"]{background-color:#f8ead2 !important;
  --peer-bg:#fffaf2;--mine-bg:linear-gradient(135deg,#f4bda9,#eda892)}

/* --- B 极简: grouped avatars, deep-green mine + line icons, no shadow --- */
.chat[data-theme="B"]{background-color:#f7f8f6 !important;color:#22312a;
  --peer-bg:#edf1ed;--peer-ink:#26332b;--mine-bg:#1c4a33;--mine-ink:#fff;
  --bubble-r:18px;--bubble-shadow:none;
  --capsule-bg:#fff;--capsule-ink:#1c2b22;--capsule-sub:#7d8a80;
  --footer-bg:#fff;--footer-r:22px;--footer-border:1px solid #e2e8e2;--footer-shadow:none;
  --input-bg:#fff;--input-ink:#22312a;--time-ink:#93a198;--accent:#1c4a33;--icon-ink:#1c4a33;
  --panel-bg:#fff;--panel-ink:#22312a}
.chat[data-theme="B"] .capsule-inner{border:1px solid #e2e8e2;box-shadow:none}
.chat[data-theme="B"] .chat-back-inner{background:transparent;box-shadow:none}
.chat[data-theme="B"] .avatar{background:transparent;box-shadow:none;width:38px;height:38px}
.chat[data-theme="B"] .row.cont .avatar,.chat[data-theme="B"] .row[data-kind="sticker"] .avatar{visibility:hidden}
.chat[data-theme="B"] .crayon-icon{display:none}
.chat[data-theme="B"] .line-icon{display:block}
.chat[data-theme="B"] .photo-btn{border:1.8px solid var(--icon-ink);width:34px;height:34px}
.chat[data-theme="B"] .wave i.played{background:#7fb894}
.chat[data-theme="B"] .row:not(.mine) .wave i.played{background:#1c4a33}

/* --- C 海边: watercolor coast photo, translucent bubbles + input --- */
.chat[data-theme="C"]{background-color:#cfe6ec !important;
  background-image:linear-gradient(180deg,rgba(255,255,255,.14),rgba(255,255,255,0) 40%,rgba(255,246,224,.16)),url("./art/scene-sea.jpg") !important;
  background-size:cover !important;background-position:center 32% !important;
  --peer-bg:rgba(255,255,255,.88);--peer-ink:#4a3a2c;--mine-bg:rgba(255,205,160,.94);--mine-ink:#6e4026;
  --bubble-r:18px;--bubble-shadow:0 4px 14px rgba(90,110,120,.14);
  --capsule-bg:rgba(255,255,255,.86);--capsule-ink:#5d4230;--capsule-sub:#9a7c5e;
  --footer-bg:rgba(255,248,235,.8);--footer-border:1px solid rgba(255,255,255,.7);
  --footer-shadow:0 8px 24px rgba(90,110,120,.18);--input-bg:rgba(255,255,255,.55);--input-ink:#5d4230;
  --time-ink:#7a6a52;--time-bg:rgba(255,255,255,.62);--accent:#d96f4e;--icon-ink:#7a5c42;
  --panel-bg:rgba(255,250,240,.94)}
.chat[data-theme="C"] .bubble:not(.sticker):not(.media),.chat[data-theme="C"] .capsule-inner,.chat[data-theme="C"] .chat-back-inner,
.chat[data-theme="C"] footer{backdrop-filter:blur(10px) saturate(1.4);-webkit-backdrop-filter:blur(10px) saturate(1.4)}
.chat[data-theme="C"] .avatar{background:rgba(255,255,255,.9)}

/* --- D 手帐: lined paper, pencil double-ring title, tape, stamp
   avatar, white/yellow sticky notes (square corners beat the global
   20px !important radius via scoped specificity + !important) --- */
.chat[data-theme="D"]{background-color:#fffdf3 !important;
  background-image:linear-gradient(90deg,transparent 36px,rgba(219,122,110,.32) 36px,rgba(219,122,110,.32) 37px,transparent 37px),
    repeating-linear-gradient(180deg,transparent 0 31px,rgba(190,170,130,.34) 31px,rgba(190,170,130,.34) 32px) !important;
  color:#5d4632;font-family:"Kaiti SC","STKaiti","KaiTi",serif;
  --peer-bg:#ffffff;--peer-ink:#4f3b2a;--mine-bg:#f9df8a;--mine-ink:#5d4632;
  --bubble-r:3px;--bubble-shadow:1px 3px 5px rgba(140,110,60,.16);
  --capsule-bg:transparent;--capsule-ink:#a34a3a;--capsule-sub:#9a7c5e;
  --footer-bg:rgba(255,255,255,.94);--footer-r:16px;--footer-border:1px solid #e8dcc0;
  --footer-shadow:0 4px 14px rgba(140,110,60,.12);--input-bg:#fffdf6;--input-ink:#5d4632;
  --time-ink:#a08a68;--accent:#c96f4a;--icon-ink:#a3714f;--panel-bg:#fffdf3;--panel-ink:#5d4632}
.chat[data-theme="D"] .capsule-inner{box-shadow:none;padding:0 26px;background:rgba(255,253,243,.78)}
.chat[data-theme="D"] .capsule-inner::before,.chat[data-theme="D"] .capsule-inner::after{
  content:"";position:absolute;inset:1px -2px;border:1.6px solid rgba(169,74,58,.75);
  border-radius:50%;pointer-events:none}
.chat[data-theme="D"] .capsule-inner::before{transform:rotate(-1.6deg)}
.chat[data-theme="D"] .capsule-inner::after{inset:3px 2px;transform:rotate(1.2deg);border-color:rgba(169,74,58,.5)}
.chat[data-theme="D"] .chat-back-inner{background:#fff;border:1px solid #e8dcc0;box-shadow:none}
.chat[data-theme="D"] .avatar{border-radius:3px;background:#fff;padding:2px;box-sizing:border-box;
  border:2px dashed #d3ba8a !important;box-shadow:1px 2px 4px rgba(140,110,60,.18);transform:rotate(-3deg)}
.chat[data-theme="D"] .row.mine .avatar{transform:rotate(3deg)}
.chat[data-theme="D"] .row.cont .avatar,.chat[data-theme="D"] .row[data-kind="sticker"] .avatar{visibility:hidden}
.chat[data-theme="D"] .bubble{padding:13px 15px 10px}
.chat[data-theme="D"] .row:not(.mine) .bubble,.chat[data-theme="D"] .row.mine .bubble{border-radius:3px !important}
.chat[data-theme="D"] .tape{display:block;position:absolute;top:-8px;left:16px;width:46px;height:15px;
  transform:rotate(-4deg);opacity:.85;pointer-events:none;
  background:repeating-linear-gradient(45deg,rgba(148,190,158,.6) 0 6px,rgba(148,190,158,.38) 6px 12px)}
.chat[data-theme="D"] .row.mine .tape{left:auto;right:16px;transform:rotate(3deg);
  background:repeating-linear-gradient(45deg,rgba(233,160,140,.62) 0 6px,rgba(233,160,140,.4) 6px 12px)}
.chat[data-theme="D"] .bubble.sticker .tape,.chat[data-theme="D"] .bubble.media .tape{display:none}
.chat[data-theme="D"] .voice-icon{width:27px;height:27px;border-radius:50%;background:#f3cf9a;color:#8a5a2e;font-size:11px}
.chat[data-theme="D"] .row.mine .voice-icon{background:#eebd63}
.chat[data-theme="D"] .wave i.played{background:#c96f4a}

/* --- E 星夜: star watercolor, moon, no avatars,
   blue/gold voice pills, dark input/nav/safe-area --- */
.chat[data-theme="E"]{background-color:#0b1430 !important;
  background-image:radial-gradient(1.6px 1.6px at 18% 22%,rgba(255,255,255,.9),transparent 60%),
    radial-gradient(1.3px 1.3px at 72% 14%,rgba(255,255,255,.8),transparent 60%),
    radial-gradient(1.8px 1.8px at 86% 38%,rgba(255,240,200,.85),transparent 60%),
    radial-gradient(1.2px 1.2px at 38% 48%,rgba(255,255,255,.65),transparent 60%),
    radial-gradient(1.5px 1.5px at 58% 66%,rgba(255,255,255,.55),transparent 60%),
    radial-gradient(1.2px 1.2px at 10% 72%,rgba(255,240,200,.6),transparent 60%),
    linear-gradient(180deg,rgba(6,10,28,.32),rgba(6,10,28,.46) 45%,rgba(6,10,28,.52)),
    url("./art/stars-watercolor.jpg") !important;
  background-size:auto,auto,auto,auto,auto,auto,cover,cover !important;
  background-position:center !important;background-repeat:no-repeat !important;
  color:#eef1ff;
  --peer-bg:transparent;--peer-ink:#f2f4ff;--mine-bg:transparent;--mine-ink:#f2d492;
  --bubble-r:0;--bubble-shadow:none;
  --capsule-bg:rgba(18,28,58,.72);--capsule-ink:#f6e7c4;--capsule-sub:#aebadd;
  --footer-bg:rgba(15,24,52,.9);--footer-border:1px solid rgba(160,180,235,.28);
  --footer-shadow:0 8px 26px rgba(0,0,0,.4);--input-bg:transparent;--input-ink:#eef1ff;
  --time-ink:#d1daf4;--accent:#e8c877;--icon-ink:#cdd8f6;
  --panel-bg:#131f42;--panel-ink:#eef1ff}
.chat[data-theme="E"] .capsule-inner{border:1px solid rgba(200,212,250,.3);box-shadow:none;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
.chat[data-theme="E"] .chat-back-inner{background:rgba(18,28,58,.72);border:1px solid rgba(200,212,250,.3);box-shadow:none;color:#eef1ff}
.chat[data-theme="E"] .chat-top-spacer{display:grid;place-items:center}
.chat[data-theme="E"] .moon{display:block;width:24px;height:24px;border-radius:50%;
  box-shadow:7px 3px 0 0 #f2d492;transform:rotate(-24deg)}
.chat[data-theme="E"] .avatar{display:none}
.chat[data-theme="E"] .msg-col{max-width:min(84%,560px)}
.chat[data-theme="E"] .row{padding:0 6px}
.chat[data-theme="E"] .bubble.text{text-shadow:0 1px 4px #071335;padding:2px 2px;font-size:16px;border-radius:0 !important}
.chat[data-theme="E"] .bubble.voice{padding:7px 14px 7px 8px;border-radius:999px !important;
  background:rgba(70,95,160,.34) !important;border:1px solid rgba(160,185,255,.38);color:#e8eeff !important}
.chat[data-theme="E"] .row.mine .bubble.voice{background:rgba(130,95,40,.34) !important;
  border-color:rgba(242,212,146,.45);color:#f6e3ae !important}
.chat[data-theme="E"] .voice-icon{width:28px;height:28px;border-radius:50%;background:#c9d8ff;color:#16224d;font-size:11px}
.chat[data-theme="E"] .row.mine .voice-icon{background:#f2d492;color:#4a3410}
.chat[data-theme="E"] .wave i.played{background:#ffd98a}
.chat[data-theme="E"] .crayon-icon{display:none}
.chat[data-theme="E"] .line-icon{display:block}
.chat[data-theme="E"] .send{color:#3a2a08 !important}
.chat[data-theme="E"] .failed{color:#ffb4a2}

/* --- F 漫画: dot grid, yellow title capsule,
   purple mine, ink borders + hard shadows, comic input --- */
.chat[data-theme="F"]{background-color:#f1ecff !important;
  background-image:radial-gradient(rgba(160,135,230,.4) 1.6px,transparent 1.8px) !important;
  background-size:18px 18px !important;color:#26232e;
  --peer-bg:#ffffff;--peer-ink:#26232e;--mine-bg:#b79cff;--mine-ink:#26232e;
  --bubble-r:18px;--bubble-shadow:3px 3px 0 #26232e;--bubble-border:2px solid #26232e;
  --capsule-bg:#ffd93b;--capsule-ink:#26232e;--capsule-sub:#5a4a1e;
  --footer-bg:#ffffff;--footer-r:20px;--footer-border:2px solid #26232e;
  --footer-shadow:3px 3px 0 #26232e;--input-bg:#fff;--input-ink:#26232e;
  --time-ink:#5a4a8a;--time-bg:#e2d7ff;--accent:#7a5af8;--icon-ink:#26232e;
  --panel-bg:#fff;--panel-ink:#26232e}
.chat[data-theme="F"] .capsule-inner{border:2px solid #26232e;box-shadow:3px 3px 0 #26232e;padding:0 16px}

.chat[data-theme="F"] .chat-back-inner{background:#fff;border:2px solid #26232e;border-radius:12px;box-shadow:2.5px 2.5px 0 #26232e}
.chat[data-theme="F"] .avatar{display:none}
.chat[data-theme="F"] .row{padding:0 4px}
.chat[data-theme="F"] .bubble.sticker{position:relative;margin-left:18px}
.chat[data-theme="F"] .bubble.sticker::before{content:"✦";position:absolute;left:-24px;bottom:14px;color:#8a6ff0;font-size:15px}
.chat[data-theme="F"] .bubble.sticker::after{content:"✦";position:absolute;right:-26px;top:8px;color:#f5b921;font-size:19px}
.chat[data-theme="F"] .voice-icon{width:28px;height:28px;border-radius:50%;background:#26232e;color:#fff;font-size:11px}
.chat[data-theme="F"] .wave i.played{background:#26232e}
.chat[data-theme="F"] .crayon-icon{display:none}
.chat[data-theme="F"] .line-icon{display:block}
.chat[data-theme="F"] .photo-btn{background:#ffd93b;border:2px solid #26232e;border-radius:11px;width:38px;height:38px;box-shadow:2px 2px 0 #26232e}

/* panel is teleported to body: re-declare theme vars on the overlay */
.theme-overlay{--panel-bg:#fffaf2;--panel-ink:#6b4f3a;--accent:#b94f40}
.theme-overlay[data-theme="B"]{--panel-bg:#fff;--panel-ink:#22312a;--accent:#1c4a33}
.theme-overlay[data-theme="C"]{--panel-bg:#fffaf0;--accent:#d96f4e}
.theme-overlay[data-theme="D"]{--panel-bg:#fffdf3;--panel-ink:#5d4632;--accent:#c96f4a}
.theme-overlay[data-theme="E"]{--panel-bg:#131f42;--panel-ink:#eef1ff;--accent:#e8c877}
.theme-overlay[data-theme="F"]{--panel-bg:#fff;--panel-ink:#26232e;--accent:#7a5af8}
.theme-overlay .theme-panel{background:var(--panel-bg);color:var(--panel-ink)}
.theme-overlay .theme-head button,.theme-overlay .theme-actions button{color:var(--panel-ink)}
.theme-overlay .theme-actions .send{color:#fff}
.theme-overlay[data-theme="E"] .theme-actions .send{color:#3a2a08}
/* ===== theme thumbnails: each card reuses its theme's real title,
   bubbles and voice pill; selected/current badges never wrap ===== */
.theme-card{position:relative;overflow:hidden;color:#5d4230}
.theme-card.sel{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.tc-head{display:flex;align-items:center;gap:6px;min-width:0}
.tc-name{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tc-cur{flex:none;font-style:normal;font-size:10px;font-weight:800;padding:2px 7px;border-radius:999px;background:rgba(127,127,127,.18)}
.tc-check{flex:none;width:19px;height:19px;border-radius:50%;display:grid;place-items:center;
  background:var(--accent);color:#fff;font-style:normal;font-size:12px;font-weight:900}
.tc-title{position:relative;justify-self:center;display:flex;align-items:center;gap:5px;max-width:100%;
  padding:4px 11px;border-radius:999px;font-size:11px;white-space:nowrap}
.tc-title small{font-size:9px;opacity:.75}
.tc-moon{display:none}
.tc-row{align-items:flex-end;gap:5px}
.tc-avatar{width:20px;height:20px;border-radius:50%;object-fit:cover;background:rgba(255,255,255,.9);flex:none}
.tc-peer,.tc-me{position:relative}
.tc-tape{display:none}
.tc-voice{display:flex;align-items:center;gap:5px;font-style:normal;padding:5px 9px;border-radius:999px;font-size:11px}
.tc-play{font-size:8px;display:grid;place-items:center;flex:none}
.tc-wave{display:flex;align-items:center;gap:2px}
.tc-wave i{width:2.5px;border-radius:2px;background:currentColor;opacity:.55}
.tc-wave i:nth-child(1){height:6px}.tc-wave i:nth-child(2){height:11px}.tc-wave i:nth-child(3){height:15px}
.tc-wave i:nth-child(4){height:9px}.tc-wave i:nth-child(5){height:13px}.tc-wave i:nth-child(6){height:7px}
.theme-card[data-theme="A"]{background:#f8ead2}
.theme-card[data-theme="A"] .tc-title{background:rgba(255,250,242,.92);color:#6b4f3a;box-shadow:0 3px 10px rgba(140,90,40,.14)}
.theme-card[data-theme="A"] .tc-peer{background:#fffaf2;color:#5d4230;border-radius:13px 13px 13px 4px;box-shadow:0 3px 10px rgba(140,90,40,.12)}
.theme-card[data-theme="A"] .tc-me,.theme-card[data-theme="A"] .tc-voice{background:#f0b09c;color:#6e3527;border-radius:13px 13px 4px 13px}
.theme-card[data-theme="A"] .tc-voice{border-radius:999px}
.theme-card[data-theme="B"]{background:#f7f8f6;color:#22312a}
.theme-card[data-theme="B"] .tc-title{background:#fff;color:#1c2b22;border:1px solid #e2e8e2}
.theme-card[data-theme="B"] .tc-avatar{background:transparent}
.theme-card[data-theme="B"] .tc-peer{background:#edf1ed;color:#26332b;border-radius:13px 13px 13px 4px}
.theme-card[data-theme="B"] .tc-me,.theme-card[data-theme="B"] .tc-voice{background:#1c4a33;color:#fff}
.theme-card[data-theme="B"] .tc-me{border-radius:13px 13px 4px 13px}
.theme-card[data-theme="C"]{background-color:#cfe6ec;background-image:url("./art/scene-sea.jpg");
  background-size:cover;background-position:center 35%;color:#4a3a2c}
.theme-card[data-theme="C"] .tc-name{text-shadow:0 1px 6px rgba(255,255,255,.9)}
.theme-card[data-theme="C"] .tc-title{background:rgba(255,255,255,.88);color:#5d4230}
.theme-card[data-theme="C"] .tc-peer{background:rgba(255,255,255,.9);color:#4a3a2c;border-radius:13px 13px 13px 4px}
.theme-card[data-theme="C"] .tc-me,.theme-card[data-theme="C"] .tc-voice{background:rgba(255,205,160,.95);color:#6e4026}
.theme-card[data-theme="C"] .tc-me{border-radius:13px 13px 4px 13px}
.theme-card[data-theme="D"]{background-color:#fffdf3;color:#5d4632;font-family:"Kaiti SC","STKaiti","KaiTi",serif;
  background-image:linear-gradient(90deg,transparent 18px,rgba(219,122,110,.3) 18px,rgba(219,122,110,.3) 19px,transparent 19px),
    repeating-linear-gradient(180deg,transparent 0 21px,rgba(190,170,130,.34) 21px,rgba(190,170,130,.34) 22px)}
.theme-card[data-theme="D"] .tc-title{background:transparent;color:#a34a3a;border:1.5px solid rgba(169,74,58,.7);
  border-radius:50%;padding:5px 16px;box-shadow:1.5px 1.5px 0 -1px rgba(169,74,58,.35)}
.theme-card[data-theme="D"] .tc-avatar{border-radius:3px;border:1.5px dashed #d3ba8a;background:#fff;transform:rotate(-3deg)}
.theme-card[data-theme="D"] .tc-peer{background:#fff;color:#4f3b2a;border-radius:3px;box-shadow:1px 2px 4px rgba(140,110,60,.16)}
.theme-card[data-theme="D"] .tc-me,.theme-card[data-theme="D"] .tc-voice{background:#f9df8a;color:#5d4632;border-radius:3px;box-shadow:1px 2px 4px rgba(140,110,60,.16)}
.theme-card[data-theme="D"] .tc-voice{border-radius:3px}
.theme-card[data-theme="D"] .tc-tape{display:block;position:absolute;top:-6px;left:10px;width:28px;height:10px;
  transform:rotate(-4deg);background:repeating-linear-gradient(45deg,rgba(148,190,158,.6) 0 5px,rgba(148,190,158,.38) 5px 10px)}
.theme-card[data-theme="D"] .tc-me .tc-tape{left:auto;right:10px;transform:rotate(3deg);
  background:repeating-linear-gradient(45deg,rgba(233,160,140,.62) 0 5px,rgba(233,160,140,.4) 5px 10px)}
.theme-card[data-theme="D"] .tc-play{width:18px;height:18px;border-radius:50%;background:#eebd63;color:#8a5a2e}
.theme-card[data-theme="E"]{background-color:#0b1430;background-image:url("./art/stars-watercolor.jpg");
  background-size:cover;background-position:center 70%;color:#eef1ff}
.theme-card[data-theme="E"] .tc-title{background:rgba(18,28,58,.72);color:#f6e7c4;border:1px solid rgba(200,212,250,.35)}
.theme-card[data-theme="E"] .tc-moon{display:block;width:13px;height:13px;border-radius:50%;
  box-shadow:4px 2px 0 0 #f2d492;transform:rotate(-24deg);margin-left:3px}
.theme-card[data-theme="E"] .tc-avatar{display:none}
.theme-card[data-theme="E"] .tc-peer{background:transparent;color:#f2f4ff;padding:2px 2px;text-shadow:0 1px 8px rgba(6,10,28,.85)}
.theme-card[data-theme="E"] .tc-me{background:transparent;color:#f2d492;padding:2px 2px;text-shadow:0 1px 8px rgba(6,10,28,.85)}
.theme-card[data-theme="E"] .tc-voice{background:rgba(130,95,40,.4);color:#f6e3ae;border:1px solid rgba(242,212,146,.5)}
.theme-card[data-theme="E"] .tc-play{width:18px;height:18px;border-radius:50%;background:#f2d492;color:#4a3410}
.theme-card[data-theme="E"] .tc-cur{background:rgba(242,212,146,.22);color:#f6e3ae}
.theme-card[data-theme="F"]{background-color:#f1ecff;color:#26232e;
  background-image:radial-gradient(rgba(160,135,230,.4) 1.5px,transparent 1.7px);background-size:15px 15px}
.theme-card[data-theme="F"] .tc-title{background:#ffd93b;color:#26232e;border:2px solid #26232e;
  box-shadow:2.5px 2.5px 0 #26232e;padding:3px 11px 3px 5px}

.theme-card[data-theme="F"] .tc-avatar{display:none}
.theme-card[data-theme="F"] .tc-peer{background:#fff;color:#26232e;border:2px solid #26232e;
  border-radius:13px 13px 13px 4px;box-shadow:2.5px 2.5px 0 #26232e}
.theme-card[data-theme="F"] .tc-me,.theme-card[data-theme="F"] .tc-voice{background:#b79cff;color:#26232e;
  border:2px solid #26232e;box-shadow:2.5px 2.5px 0 #26232e}
.theme-card[data-theme="F"] .tc-me{border-radius:13px 13px 4px 13px}
.theme-card[data-theme="F"] .tc-play{width:18px;height:18px;border-radius:50%;background:#26232e;color:#fff}
/* --- Appearance dialog structure (functional, theme visuals above) ---
   Teleported to body: the overlay sits above the bottom nav (z 80),
   dims and blocks the background, and is sized to the visual
   viewport so the action bar stays visible above the keyboard.
   The panel is a flex column: head and actions never scroll away,
   only the card grid does. */
:global(body.chat-theme-open){overflow:hidden}
.theme-overlay{position:fixed;left:0;right:0;top:0;height:100dvh;z-index:120;
  display:flex;align-items:flex-end;justify-content:center;
  background:rgba(43,28,18,.45);overscroll-behavior:contain;touch-action:none}
.theme-overlay .theme-panel{position:relative;left:auto;bottom:auto;transform:none;
  width:min(560px,100%);max-height:100%;overflow:hidden;display:flex;flex-direction:column;
  padding-bottom:calc(18px + env(safe-area-inset-bottom));box-sizing:border-box;outline:none}
.theme-overlay .theme-head,.theme-overlay .theme-actions,.theme-overlay .theme-msg{flex:none}
.theme-overlay .theme-grid{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;
  touch-action:pan-y;-webkit-overflow-scrolling:touch}
.theme-overlay .theme-actions button{min-height:44px}
.theme-overlay .theme-head button{min-width:44px;min-height:44px}
.theme-overlay button:focus-visible{outline:2px solid #b94f40;outline-offset:2px}
@media(min-width:700px){.theme-overlay{align-items:center;padding:24px;box-sizing:border-box}
  .theme-overlay .theme-panel{max-height:calc(100% - 0px)}}
</style>
