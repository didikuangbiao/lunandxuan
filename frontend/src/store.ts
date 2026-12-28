import { defineStore } from "pinia";
import { ref } from "vue";
import { mergeList, noteDeletions } from "./storeMerge";
import {
  SubmissionIds,
  fingerprintFormData,
  fingerprintJson,
} from "./submission";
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
  const cursors: Record<string, string | null> = {};
  const tombstones = new Set<string>();
  const submissions = new SubmissionIds();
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
        if (before && before.me === data.me) {
          // Retain loaded history; snapshot wins for contained records.
          const pad = (n: number) => String(n).padStart(12, "0");
          const keep = <T,>(fresh: T[], loaded: T[], key: (x: T) => string) => {
            const floor = fresh.length ? fresh.map(key).sort()[0] : null;
            noteDeletions(loaded, fresh, key, floor, tombstones);
            return mergeList(fresh, loaded, key, tombstones);
          };
          data.diaries = keep(data.diaries, before.diaries, (d: any) => d.day + "|" + d.uid);
          data.moods = keep(data.moods, before.moods, (d: any) => d.day + "|" + d.uid);
          data.questions = keep(data.questions, before.questions, (q: any) => pad(q.id));
          data.letters = keep(data.letters, before.letters, (l: any) => pad(l.due) + "|" + pad(l.id));
          if (data.life && before.life)
            data.life.keepsakes = keep(data.life.keepsakes, before.life.keepsakes, (k: any) => pad(k.id));
        } else {
          // Account switch / logout: isolate caches and cursors.
          for (const k of Object.keys(cursors)) delete cursors[k];
          tombstones.clear(); submissions.clear();
        }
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
    // Immutable submission snapshot: the request_id is bound to a
    // content hash of exactly what is sent. Retrying the identical
    // snapshot (incl. after a lost response) reuses the id;
    // re-recording, swapping an attachment or editing a field hashes
    // differently and gets a new id. Confirmed success clears the
    // binding; a 409 releases it so the kept draft can be resubmitted
    // under a fresh id instead of conflicting forever.
    let fingerprint = "", requestId = "";
    try {
      if (method === "POST") {
        try {
          if (body instanceof FormData) {
            const snapshot = new FormData();
            for (const [name, value] of body.entries())
              snapshot.append(name, value);
            fingerprint = await fingerprintFormData(path, snapshot);
            const explicit = snapshot.get("request_id");
            requestId = submissions.assign(
              fingerprint,
              typeof explicit === "string" && explicit ? explicit : undefined,
            );
            snapshot.set("request_id", requestId);
            body = snapshot;
          } else {
            const obj: any =
              body && typeof body === "object" ? { ...(body as any) } : {};
            fingerprint = await fingerprintJson(path, obj);
            requestId = submissions.assign(
              fingerprint,
              typeof obj.request_id === "string" && obj.request_id
                ? obj.request_id
                : undefined,
            );
            obj.request_id = requestId;
            body = obj;
          }
        } catch {
          // Hashing must never block the submission itself; an
          // unhashable snapshot simply gets a one-off id.
          fingerprint = "unhashable:" + crypto.randomUUID();
          requestId = submissions.assign(fingerprint);
          if (body instanceof FormData) body.set("request_id", requestId);
          else if (body && typeof body === "object")
            body = { ...(body as any), request_id: requestId };
          else body = { request_id: requestId };
        }
      }
      await api(path, method, body);
      if (fingerprint) submissions.confirm(fingerprint, requestId);
      await sync();
      return true;
    } catch (e: any) {
      if (fingerprint && e.status === 409)
        submissions.release(fingerprint, requestId);
      toast(e.status ? e.message : "网络中断，请刷新确认后再试");
      return false;
    } finally {
      busy.value = false;
    }
  }
  async function historyPage(kind: string, extra = "") {
    if (cursors[kind] === null) return [];
    const cursor = cursors[kind] ? "&cursor=" + encodeURIComponent(cursors[kind]!) : "";
    const data = await api(`history?kind=${kind}&limit=100${cursor}${extra}`);
    cursors[kind] = data.next_cursor;
    return data.items as any[];
  }
  function merge<T>(list: T[], items: T[], key: (x: T) => string) {
    const seen = new Set(list.map(key));
    for (const item of items) if (!seen.has(key(item))) list.push(item);
  }
  // Pull one older page of each long-lived record type into state.
  async function loadEarlier() {
    const s = state.value;
    if (!s) return 0;
    // Seed cursors from the oldest record snapshot already delivered.
    if (cursors.diaries === undefined && s.diaries.length) {
      const d = s.diaries[s.diaries.length - 1];
      cursors.diaries = d.day + "|" + d.uid;
    }
    if (cursors.moods === undefined && s.moods.length) {
      const m = s.moods[s.moods.length - 1];
      cursors.moods = m.day + "|" + m.uid;
    }
    if (cursors.questions === undefined && s.questions.length)
      cursors.questions = String(s.questions[s.questions.length - 1].id);
    if (cursors.letters === undefined && s.letters.length) {
      const l = s.letters[s.letters.length - 1];
      cursors.letters = l.due + "|" + l.id;
    }
    if (cursors.keepsakes === undefined && s.life.keepsakes.length)
      cursors.keepsakes = String(s.life.keepsakes[s.life.keepsakes.length - 1].id);
    let added = 0;
    const before = [s.diaries.length, s.moods.length, s.questions.length, s.letters.length, s.life.keepsakes.length];
    merge(s.diaries, await historyPage("diaries"), (d) => d.day + "|" + d.uid);
    merge(s.moods, await historyPage("moods"), (m) => m.day + "|" + m.uid);
    merge(s.questions, await historyPage("questions"), (q) => "q" + q.id);
    merge(s.letters, await historyPage("letters"), (l) => "l" + l.id);
    merge(s.life.keepsakes, await historyPage("keepsakes"), (k: any) => "k" + k.id);
    s.diaries.sort((a, b) => b.day.localeCompare(a.day));
    s.moods.sort((a, b) => b.day.localeCompare(a.day));
    s.questions.sort((a, b) => b.id - a.id);
    s.letters.sort((a, b) => b.due - a.due);
    const after = [s.diaries.length, s.moods.length, s.questions.length, s.letters.length, s.life.keepsakes.length];
    added = after.reduce((n, v, i) => n + v - before[i], 0);
    if (!added) toast("已经是最早的记录啦");
    return added;
  }
  // Exact-day fetch so calendar / last-year views work beyond page one.
  async function loadDay(day: string) {
    const s = state.value;
    if (!s || s.diaries.some((d) => d.day === day)) return;
    const [diaries, moods] = await Promise.all([
      api(`history?kind=diaries&day=${day}`),
      api(`history?kind=moods&day=${day}`),
    ]).catch(() => [null, null]);
    if (diaries) merge(s.diaries, diaries.items, (d) => d.day + "|" + d.uid);
    if (moods) merge(s.moods, moods.items, (m) => m.day + "|" + m.uid);
  }
  return { state, ready, busy, notice, error, sync, toast, send, loadEarlier, loadDay };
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
