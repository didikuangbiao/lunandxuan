import { ref, onMounted, onBeforeUnmount, watch, computed } from "vue";
import { api, useHome } from "./store";
import type { PageMeta } from "./storeMerge";
export type Point = [number, number];
export type Keepsake = {
  id: number;
  uid: number;
  kind: "voice" | "gift";
  body: string;
  spot: string;
  at: number;
  due: number;
  seen: number;
  mime: string | null;
  transcript?: string | null;
};
export type Decor = { slot: string; style: number; x: number };
export type Life = {
  born: number | null;
  outfit: number;
  alarm: string;
  reveal: string;
  revealed: boolean;
  nights: {
    id: number;
    uid: number;
    start: number;
    wake: number;
    hearts: number;
    letters: number;
    actions: { action: string; at: number }[];
  }[];
  wishes: { uid: number; day: string; total: number }[];
  flowers: {
    id: number;
    type: number;
    day: string | null;
    at: number;
    water: number;
    watered: string | null;
  }[];
  decorations: Decor[];
  care: { id: number; uid: number; action: string; at: number }[];
  keepsakes: Keepsake[];
  keepsakes_page?: PageMeta;
  capsules: { id: number; uid: number; body: string; at: number; due: number; opened: number }[];
  rps: { id: number; uid: number; choice: number | null; at: number; round?: number }[];
};
type Visit = {
  online: boolean;
  room: boolean;
  invited: boolean;
  sky: boolean;
  peer: Point | null;
  burst: number;
  pulse: number;
};
// Module-level singleton: App and Companions share one visit loop/state.
const sharedLive = ref<Visit>();
const sharedPoint = ref<Point | null>(null);
const placeProviders: (() => string)[] = [];
let visitRefs = 0;
let visitTimer = 0;
let visitSeq = 0;
let visitTab = "";
const visitVisible = ref(typeof document === "undefined" || !document.hidden);
function currentPlace() {
  if (!visitVisible.value) return "away";
  // Last registered provider is the most specific (Companions over App).
  return placeProviders[placeProviders.length - 1]?.() || "home";
}
async function visitPing(invite = false) {
  const home = useHome();
  clearTimeout(visitTimer);
  const id = ++visitSeq;
  const place = currentPlace();
  try {
    const response = await fetch("/api/visit", {
      method: "POST",
      headers: { "X-Home": "1", "Content-Type": "application/json" },
      body: JSON.stringify({
        place,
        tab: visitTab,
        invite,
        x: sharedPoint.value?.[0],
        y: sharedPoint.value?.[1],
      }),
      keepalive: place === "away",
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) throw Error();
    const result: Visit = await response.json();
    if (id !== visitSeq) return;
    if (invite) home.toast("已邀请对方来看星星");
    if (
      sharedLive.value &&
      (sharedLive.value.invited !== result.invited ||
        sharedLive.value.pulse !== result.pulse) &&
      !home.busy
    )
      void home.sync();
    if (result.pulse && result.pulse !== sharedLive.value?.pulse)
      home.toast("收到了对方的心跳 ♥");
    sharedLive.value = result;
    return result;
  } catch {
    if (id === visitSeq) sharedLive.value = undefined;
    if (invite) home.toast("邀请没发出，请重试");
  } finally {
    if (id === visitSeq && visitRefs > 0 && currentPlace() !== "away")
      visitTimer = window.setTimeout(
        () => visitPing(),
        currentPlace() === "sky" ? 100 : 2500,
      );
  }
}
function visitRefresh() {
  const was = visitVisible.value;
  visitVisible.value = !document.hidden;
  if (was !== visitVisible.value) {
    sharedPoint.value = null;
    void visitPing();
  }
}
function visitHide() {
  if (visitVisible.value) {
    visitVisible.value = false;
    sharedPoint.value = null;
    void visitPing();
  }
}
export function useVisit(place: () => string) {
  const area = computed(() => (visitVisible.value ? place() : "away"));
  watch(area, () => {
    sharedPoint.value = null;
    if (visitRefs > 0) void visitPing();
  });
  onMounted(() => {
    placeProviders.push(place);
    visitRefs++;
    if (visitRefs === 1) {
      visitTab = crypto.randomUUID();
      document.addEventListener("visibilitychange", visitRefresh);
      window.addEventListener("pagehide", visitHide);
      window.addEventListener("pageshow", visitRefresh);
    }
    void visitPing();
  });
  onBeforeUnmount(() => {
    const i = placeProviders.indexOf(place);
    if (i >= 0) placeProviders.splice(i, 1);
    visitRefs = Math.max(0, visitRefs - 1);
    if (visitRefs === 0) {
      document.removeEventListener("visibilitychange", visitRefresh);
      window.removeEventListener("pagehide", visitHide);
      window.removeEventListener("pageshow", visitRefresh);
      clearTimeout(visitTimer);
      visitSeq++;
    } else {
      void visitPing();
    }
  });
  return { live: sharedLive, point: sharedPoint, ping: visitPing };
}
export function ritual(
  action: string,
  value = 0,
  clock?: string,
  day?: string,
) {
  const home = useHome();
  // Each tap is a distinct event, even while a previous snapshot is in flight.
  if (action === "miss" || action === "heart") {
    return api("ritual", "POST", { action }).then(
      async () => {
        await home.sync();
        return true;
      },
      () => {
        home.toast("网络异常，请刷新确认");
        return false;
      },
    );
  }
  return home.send("ritual", { action, value, clock, day });
}
