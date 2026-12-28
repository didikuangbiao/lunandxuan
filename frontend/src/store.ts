import { defineStore } from "pinia";
import { ref } from "vue";
export type Note = { uid: number; body: string };
export type Diary = Note & { photo: string | null; day: string };
export type Mood = Note & { weather: number; day: string };
export type Question = Note & {
  id: number;
  day: string;
  blind: number;
  status: string;
  answers: (Note & { at: number })[];
};
export type Letter = Note & {
  id: number;
  at: number;
  due: number;
  seen: number;
};
export type Interaction = Note & {
  id: number;
  status: string;
  until: number;
  reply: string;
};
export type State = {
  life: import("./life").Life;
  room: RoomState;
  me: number;
  alerts: { id: number; kind: string; at: number }[];
  now: number;
  today: string;
  couple: { start: string | null; meet: string | null };
  users: { id: number; name: string; animal?: string; city?: string; outfit?: string; last_seen?: number | null }[];
  diaries: Diary[];
  moods: Mood[];
  questions: Question[];
  letters: Letter[];
  events: Interaction[];
  favorites: string[];
  wishList: { id: number; uid: number; body: string; done: number; at: number }[];
  categories: string[];
};
export async function api(path: string, method = "GET", body?: unknown) {
  const multipart = body instanceof FormData;
  const res = await fetch("/api/" + path, {
    method,
    headers: {
      "X-Home": "1",
      ...(!multipart && body ? { "Content-Type": "application/json" } : {}),
    },
    body: multipart ? body : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok)
    throw Object.assign(
      new Error(
        typeof data?.detail === "string"
          ? data.detail
          : res.status === 413
            ? "图片太大了"
            : "提交未成功，请检查输入",
      ),
      { status: res.status },
    );
  return data;
}
export const useHome = defineStore("home", () => {
  const state = ref<State>(),
    ready = ref(false),
    busy = ref(false),
    error = ref(""),
    notice = ref("");
  let revision = 0,
    timer = 0;
  function toast(message: string) {
    notice.value = message;
    clearTimeout(timer);
    timer = window.setTimeout(() => (notice.value = ""), 2800);
  }
  async function sync() {
    const id = ++revision;
    try {
      const data = await api("state");
      if (id === revision) {
        const before = state.value;
        state.value = data;
        error.value = "";
        if (
          before &&
          data.alerts?.some(
            (a: { id: number; kind: string }) =>
              a.kind === "hug_seen" &&
              !before.alerts?.some((old) => old.id === a.id),
          )
        ) {
          const other = data.users?.find(
            (user: { id: number }) => user.id !== data.me,
          );
          toast((other?.name || "对方") + "收下你的抱抱啦");
        }
        const fresh = before
          ? data.alerts?.find(
              (a: { id: number; kind: string }) =>
                ["pat", "kiss"].includes(a.kind) &&
                !before.alerts?.some((old) => old.id === a.id),
            )
          : undefined;
        if (fresh) {
          const other = data.users?.find(
            (user: { id: number }) => user.id !== data.me,
          );
          toast(
            (other?.name || "对方") +
              (fresh.kind === "pat" ? "摸了摸你的头" : "亲了你一下"),
          );
        }
      }
    } catch (e: any) {
      if (id !== revision) return;
      if (e.status === 401) state.value = undefined;
      else error.value = "暂时无法同步，请检查网络后重试";
    } finally {
      ready.value = true;
    }
  }
  async function send(path: string, body?: unknown, method = "POST") {
    if (busy.value) { toast("稍等一下"); return false; }
    busy.value = true;
    try {
      await api(path, method, body);
      await sync();
      return true;
    } catch (e: any) {
      toast(e.status ? e.message : "网络中断，请刷新确认后再试");
      return false;
    } finally {
      busy.value = false;
    }
  }
  return { state, ready, busy, notice, error, sync, toast, send };
});

export type Drawing = {
  id: number;
  title: string;
  blind: number;
  turn: number;
  rounds: number;
  status: "open" | "confirm" | "done";
  created: number;
  finished: number | null;
};
export type RoomState = {
  mode: string;
  scene: "autumn" | "rain" | "night" | "snow";
  frames: { slot: number; item: string | null; version: number }[];
  drawings: Drawing[];
};

export function fixDuration(e: Event) {
  const a = e.target as HTMLAudioElement;
  if (a.duration === Infinity) {
    a.currentTime = 1e7;
    a.ontimeupdate = () => {
      a.ontimeupdate = null;
      a.currentTime = 0;
    };
  }
}
