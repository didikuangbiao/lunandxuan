import { ref, onMounted, onBeforeUnmount, watch, computed } from "vue";
import { api, useHome } from "./store";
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
  capsules: { id: number; uid: number; body: string; at: number; due: number; opened: number }[];
  rps: { id: number; uid: number; choice: number; at: number }[];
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
export function useVisit(place: () => string) {
  const home = useHome();
  const tab = crypto.randomUUID();
  const live = ref<Visit>(),
    point = ref<Point | null>(null);
  const visible = ref(!document.hidden);
  const area = computed(() => (visible.value ? place() : "away"));
  let timer = 0,
    seq = 0;
  async function ping(invite = false) {
    clearTimeout(timer);
    const id = ++seq,
      p = area.value;
    try {
      const response = await fetch("/api/visit", {
        method: "POST",
        headers: { "X-Home": "1", "Content-Type": "application/json" },
        body: JSON.stringify({
          place: p,
          tab,
          invite,
          x: point.value?.[0],
          y: point.value?.[1],
        }),
        keepalive: p === "away",
        signal: AbortSignal.timeout(4500),
      });
      if (!response.ok) throw Error();
      const result: Visit = await response.json();
      if (id !== seq) return;
      if (invite) home.toast("已邀请对方来看星星");
      if (
        live.value &&
        (live.value.invited !== result.invited ||
          live.value.pulse !== result.pulse) &&
        !home.busy
      )
        void home.sync();
      if (result.pulse && result.pulse !== live.value?.pulse)
        home.toast("收到了对方的心跳 ♥");
      live.value = result;
      return result;
    } catch {
      if (id === seq) live.value = undefined;
      if (invite) home.toast("邀请没发出，请重试");
    } finally {
      if (id === seq && area.value !== "away")
        timer = window.setTimeout(
          () => ping(),
          area.value === "sky" ? 100 : 2500,
        );
    }
  }
  function hide() {
    visible.value = false;
  }
  function refresh() {
    visible.value = !document.hidden;
  }
  watch(
    area,
    () => {
      point.value = null;
      void ping();
    },
    { flush: "sync" },
  );
  onMounted(() => {
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", refresh);
    void ping();
  });
  onBeforeUnmount(() => {
    document.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("pagehide", hide);
    window.removeEventListener("pageshow", refresh);
    hide();
    clearTimeout(timer);
  });
  return { live, point, ping };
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
