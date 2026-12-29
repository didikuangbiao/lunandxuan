import { defineStore } from "pinia";
import { ref } from "vue";
import {
  SnapshotCache,
  stageEarlierPages,
  recordId,
  type Deletion,
  type PageMeta,
  type RecordKind,
} from "./storeMerge";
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
  // Own chat appearance, synced per account (rev is monotonic).
  chatTheme?: { theme: string; rev: number };
  // Snapshot completeness / paging boundary per kind, plus deletion
  // info recorded server-side (see storeMerge). Optional so an older
  // server response still merges with inferred meta.
  pages?: Partial<Record<RecordKind, PageMeta>>;
  deletions?: Deletion[];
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
  const cache = new SnapshotCache();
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
        // Same account: retain loaded earlier pages, drop records
        // the snapshot completeness / boundary / deletion info show
        // as deleted. Account switch: merge against nothing so no
        // cache, cursor or pending submission leaks across accounts.
        const same = cache.beginSync(data.me, data.deletions) && !!before;
        if (!same) submissions.clear();
        const loaded = <T,>(list: T[] | undefined) => (same ? list : []);
        data.diaries = cache.merge("diaries", data.diaries, loaded(before?.diaries), data.pages?.diaries);
        data.moods = cache.merge("moods", data.moods, loaded(before?.moods), data.pages?.moods);
        data.questions = cache.merge("questions", data.questions, loaded(before?.questions), data.pages?.questions);
        data.letters = cache.merge("letters", data.letters, loaded(before?.letters), data.pages?.letters);
        if (data.life)
          data.life.keepsakes = cache.merge("keepsakes", data.life.keepsakes, loaded(before?.life?.keepsakes), data.life.keepsakes_page);
        // A poll begun before a theme save may arrive after it.
        if (same && before?.chatTheme && before.chatTheme.rev > (data.chatTheme?.rev ?? -1))
          data.chatTheme = before.chatTheme;
        state.value = data;
        error.value = "";
        if (
          same && before &&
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
        const fresh = same && before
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
      if (e.status === 401) {
        state.value = undefined;
        cache.reset();
        submissions.clear();
      }
      else error.value = "暂时无法同步，请检查网络后重试";
    } finally {
      ready.value = true;
    }
  }
  // A deletion made on this device: drop the record from the loaded
  // cache immediately (even if the following sync fails) and remember
  // it so an in-flight earlier page cannot resurrect it. The next
  // sync confirms it via server deletion info.
  function noteActiveDelete(path: string) {
    const s = state.value;
    if (!s) return;
    const drop = <T,>(kind: RecordKind, list: T[], id: string) => {
      cache.noteActiveDelete(kind, id);
      return list.filter((x) => recordId[kind](x) !== id);
    };
    let match = path.match(/^diaries\/(\d{4}-\d{2}-\d{2})$/);
    if (match) s.diaries = drop("diaries", s.diaries, match[1] + "|" + s.me);
    else if ((match = path.match(/^letters\/(\d+)$/)))
      s.letters = drop("letters", s.letters, match[1]);
    else if ((match = path.match(/^keepsakes\/(\d+)$/)) && s.life)
      s.life.keepsakes = drop("keepsakes", s.life.keepsakes, match[1]);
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
      if (method === "DELETE") noteActiveDelete(path);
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
  let loadingEarlier = false;
  async function historyPage(kind: RecordKind, cursor: string) {
    const query = cursor ? "&cursor=" + encodeURIComponent(cursor) : "";
    const data = await api(`history?kind=${kind}&limit=100${query}`);
    return { items: data.items as any[], next_cursor: data.next_cursor };
  }
  // Pull one older page of each long-lived record type into state.
  // Cursors start at the snapshot boundary from the page meta and
  // only move as earlier pages load; deletions never move them, so
  // already-loaded earlier pages are unaffected by a delete. Pages
  // are applied to the current state, so a sync landing mid-fetch
  // (including a deletion) is respected instead of overwritten.
  async function loadEarlier() {
    const s = state.value;
    if (!s || loadingEarlier) return 0; // no concurrent double-tap batches
    loadingEarlier = true;
    try {
    const kinds: RecordKind[] = ["diaries", "moods", "questions", "letters", "keepsakes"];
    // Stage the whole batch first: a mid-batch failure commits no
    // cursor and no merge, so retrying cannot skip a page.
    const staged = await stageEarlierPages(cache, kinds, historyPage);
    const pages = new Map<RecordKind, any[]>(
      [...staged].map(([kind, page]) => [kind, page.items]),
    );
    const target = state.value;
    if (!target || target.me !== s.me) return 0; // account switched mid-fetch
    let added = 0;
    const pull = <T,>(kind: RecordKind, list: T[]) => {
      const page = cache.mergeEarlier(kind, list, pages.get(kind) ?? []);
      added += page.added;
      return page.items;
    };
    target.diaries = pull("diaries", target.diaries);
    target.moods = pull("moods", target.moods);
    target.questions = pull("questions", target.questions);
    target.letters = pull("letters", target.letters);
    if (target.life) target.life.keepsakes = pull("keepsakes", target.life.keepsakes);
    target.diaries.sort((a, b) => b.day.localeCompare(a.day));
    target.moods.sort((a, b) => b.day.localeCompare(a.day));
    target.questions.sort((a, b) => b.id - a.id);
    target.letters.sort((a, b) => b.due - a.due || b.id - a.id);
    if (target.life) target.life.keepsakes.sort((a, b) => b.id - a.id);
    cache.commitEarlier(staged); // cursors advance with the merge, together
    if (!added) toast("已经是最早的记录啦");
    return added;
    } catch {
      toast("加载失败，点重试不会丢记录");
      return 0;
    } finally {
      loadingEarlier = false;
    }
  }
  // Exact-day fetch so calendar / last-year views work beyond page one.
  async function loadDay(day: string) {
    const s = state.value;
    if (!s || s.diaries.some((d) => d.day === day)) return;
    const [diaries, moods] = await Promise.all([
      api(`history?kind=diaries&day=${day}`),
      api(`history?kind=moods&day=${day}`),
    ]).catch(() => [null, null]);
    const target = state.value;
    if (!target || target.me !== s.me) return; // account switched mid-fetch
    if (diaries) target.diaries = cache.mergeEarlier("diaries", target.diaries, diaries.items).items;
    if (moods) target.moods = cache.mergeEarlier("moods", target.moods, moods.items).items;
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
