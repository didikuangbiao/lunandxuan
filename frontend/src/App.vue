<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted, watch, nextTick } from "vue";
import { Images, Star, CalendarDays, BookOpen, Mail, MessageCircleQuestion, Bookmark } from "lucide-vue-next";
import flowerArt from "./art/doodles/flower.svg";
import leafArt from "./art/doodles/leaf.svg";
import shellArt from "./art/doodles/shell.svg";
import pencilArt from "./art/doodles/pencil.svg";
import moonArt from "./art/doodles/moon.svg";
import boltArt from "./art/doodles/bolt.svg";
import missArt from "./art/doodles/miss.svg";
import bedArt from "./art/doodles/bed.svg";
import catArt from "./art/doodles/cat.svg";
import gardenArt from "./art/doodles/garden.svg";
import touchArt from "./art/doodles/touch.svg";
import pulseArt from "./art/doodles/pulse.svg";
import sunriseArt from "./art/doodles/sunrise.svg";
import heartArt from "./art/doodles/heart.svg";
import mendArt from "./art/doodles/mend.svg";
import Security from "./Security.vue";
import SignIn from "./SignIn.vue";
import PushSettings from "./PushSettings.vue";
import Sketch from "./Sketch.vue";
import Companions from "./Companions.vue";
import Play from "./Play.vue";
import CharacterPreview from "./CharacterPreview.vue";
import PhotoWall from "./PhotoWall.vue";
import WishList from "./WishList.vue";
import Chat from "./Chat.vue";
const companions = ref<InstanceType<typeof Companions>>();
const calBgs = ["spring", "summer", "autumn", "winter"];
const seasonOf = () => calBgs[Math.floor(((new Date().getMonth() + 1) % 12) / 3)];
const calBg = ref(localStorage.getItem("cal-bg") || seasonOf());
const setCalBg = (b: string) => { calBg.value = b; localStorage.setItem("cal-bg", b); };
const immersive = ref(false);
const worldConfirm = ref(false);
const noRemind = ref(false);
function askWorld() {
  if (localStorage.getItem("world-no-remind")) immersive.value = true;
  else worldConfirm.value = true;
}
function confirmWorld() {
  if (noRemind.value) localStorage.setItem("world-no-remind", "1");
  worldConfirm.value = false;
  immersive.value = true;
}
const editing = ref(false),
  meeting = ref(false);
function meetRoom() {
  meeting.value = true;
  window.setTimeout(() => (meeting.value = false), 2200);
}
import Room from "./Room.vue";
import Scene from "./Scene.vue";
import {
  useHome,
  api,
  type Question,
  type Letter,
  type Interaction,
} from "./store";
import { dayOf, days, display, grid, shift } from "./date";
import { poster } from "./export";
import { useVisit } from "./life";
import { useSky } from "./sky";
const { setCity } = useSky();
const city = ref(localStorage.getItem("sky-city") || "");
async function saveCity() {
  if (!city.value.trim()) return;
  const ok = await setCity(city.value.trim());
  if (!ok) return home.toast("没找到这个城市，换个写法");
  if (await home.send("city", { city: city.value.trim() }, "PUT"))
    home.toast("城市已保存，环境跟着变啦");
}
const { live } = useVisit(() => "home");
const clockTick = ref(Date.now());
const night = computed(() => { const h = new Date(clockTick.value).getHours(); return h >= 21 || h < 6; });
const home = useHome();
const inside = ref(false),
  artwork = ref(0);
function enterRoom(id = 0) {
  artwork.value = id;
  inside.value = true;
}
const s = computed(() => home.state!);
const previewSkin = ref("");
const emblems = { A: flowerArt, B: leafArt, C: shellArt, D: pencilArt, E: moonArt, F: boltArt };
const skin = computed(() => {
  const id = previewSkin.value || s.value?.chatTheme?.theme || "A";
  return Object.hasOwn(emblems, id) ? id as keyof typeof emblems : "A";
});
watch([skin, () => s.value?.me], ([id, me]) => {
  const root = document.documentElement;
  if (me) root.dataset.skin = id;
  else delete root.dataset.skin;
  const color = getComputedStyle(root).getPropertyValue("--surface").trim();
  document.querySelector("meta[name=theme-color]")?.setAttribute("content", color || "#f6f7f8");
}, { immediate: true });
const page = ref(0),
  chatOpen = ref(false),
  chatUnread = ref(0),
  panel = ref(""),
  selected = ref(""),
  filter = ref("日历"),
  month = ref("");
const emptyText: Record<string, string> = {
  日历: "这一天还没有日记、问答或信件",
  双人日记: "还没有一起写过日记",
  问答: "还没有问过彼此问题",
  信件: "暂时没有已送达的信件",
  收藏: "喜欢的故事，点星星收藏",
};
const draftDay = ref("");
const day = computed(() =>
  panel.value === "留下这一刻"
    ? draftDay.value
    : page.value
      ? selected.value
      : s.value.today,
);
const filing = import.meta.env.VITE_ICP_NUMBER;
const demo =
  ["127.0.0.1", "localhost"].includes(location.hostname) &&
  ["8035", "8036", "8038"].includes(location.port);
const names = computed(() => s.value.users.map((x) => x.name));
const name = (id: number) => names.value[id - 1];
const moods = computed(() =>
  s.value.moods.filter((m) => m.day === s.value.today),
);
const weather = ["晴天", "晴间多云", "阴天", "小雨", "暴雨", "彩虹", "想你了"];
const diaries = (d: string) =>
  s.value.diaries.filter((x) => x.day === d).sort((a, b) => a.uid - b.uid);
const entry = (uid: number) => diaries(day.value).find((x) => x.uid === uid);
const pending = computed(() =>
  s.value.questions.filter(
    (q) =>
      q.status === "open" &&
      (q.blind || q.uid !== s.value.me) &&
      !q.answers.length,
  ),
);
const unread = computed(() =>
  s.value.letters.filter((l) => l.uid !== s.value.me && !l.seen),
);
const future = computed(() =>
  s.value.letters.filter((l) => l.due > s.value.now),
);
const card = computed(() => s.value.events.find((x) => x.status === "pending"));
const FORTUNES = [
  "今天适合给对方一个长长的抱抱",
  "宜：一起喝奶茶，忌：冷战超过十分钟",
  "今天的幸运是对方的一句晚安",
  "宜：分享一首歌，忌：已读不回",
  "今天适合拍一张合照存进回忆",
  "宜：夸夸对方，忌：翻旧账",
  "今天的甜度由你们决定",
  "宜：早点睡，梦里见面",
  "今天适合埋一个时光胶囊",
  "宜：猜拳定奶茶，输的人请客",
  "今天的风很温柔，像对方的声音",
  "宜：录一段声音日记",
];
const fortune = computed(() => {
  const d = new Date(clockTick.value);
  const seed = d.getFullYear() * 372 + (d.getMonth() + 1) * 31 + d.getDate();
  return FORTUNES[seed % FORTUNES.length];
});
const meetIn = computed(() =>
  s.value.couple.meet ? days(s.value.couple.meet, s.value.today) : -1,
);
const celebrate = computed(() => {
  void clockTick.value;
  if (!s.value.couple.start) return meetIn.value === 0;
  const d = days(s.value.today, s.value.couple.start) + 1;
  return d % 100 === 0 || meetIn.value === 0;
});
const presence = computed(() => {
  void clockTick.value;
  const other = s.value.users.find((u) => u.id !== s.value.me);
  if (!other) return "";
  if (live?.value?.online) return other.name + "正在陪你";
  const seen = other.last_seen;
  if (!seen) return "";
  const mins = Math.max(0, Math.floor((Date.now() / 1000 - seen) / 60));
  if (mins < 2) return other.name + "刚刚来过";
  if (mins < 60) return other.name + " " + mins + " 分钟前来过";
  if (mins < 1440) return other.name + " " + Math.floor(mins / 60) + " 小时前来过";
  return other.name + " " + Math.floor(mins / 1440) + " 天前来过";
});
const perfectDay = computed(() => {
  const moodUids = new Set(moods.value.map((m) => m.uid));
  const diaryUids = new Set(diaries(s.value.today).map((d) => d.uid));
  return (moodUids.has(1) && moodUids.has(2)) || (diaryUids.has(1) && diaryUids.has(2));
});
const memoryIcons = [CalendarDays, BookOpen, MessageCircleQuestion, Mail, Bookmark];
const shortcuts = [
  { label: "偷偷想你", icon: missArt },
  { label: "双人卧室", icon: bedArt },
  { label: "我们的猫", icon: catArt },
  { label: "爱情花园", icon: gardenArt },
  { label: "指尖相遇", icon: touchArt },
  { label: "发送心跳", icon: pulseArt },
  { label: "早安回顾", icon: sunriseArt },
];
const text = ref(""),
  token = ref(""),
  start = ref(""),
  meet = ref(""),
  category = ref(""),
  blind = ref(false),
  due = ref(""),
  forecast = ref(0);
const file = ref<File>(),
  preview = ref(""),
  remove = ref(false),
  image = ref(""),
  hugging = ref(false),
  expanded = ref(false);
const qid = ref(0),
  lid = ref(0),
  eid = ref(0);
const q = computed(() => s.value.questions.find((x) => x.id === qid.value));
const letter = computed(() => s.value.letters.find((x) => x.id === lid.value));
const event = computed(() => s.value.events.find((x) => x.id === eid.value));
const target = computed(() =>
  panel.value === "纪念卡"
    ? "d" + day.value
    : panel.value === "问答"
      ? "q" + qid.value
      : "l" + lid.value,
);
const canSave = computed(
  () =>
    panel.value === "纪念卡" ||
    (panel.value === "问答" && q.value?.status === "done") ||
    (panel.value === "慢递信箱" &&
      letter.value &&
      letter.value.due <= s.value.now),
);
const fav = (key: string) => s.value.favorites.includes(key);
const list = computed(() => {
  const data = [
    ...[...new Set(s.value.diaries.map((d) => d.day))].map((date) => ({
      date,
      key: "d" + date,
      label: "双人日记",
      title: diaries(date)
        .map((d) => d.body || "一张照片")
        .join(" · "),
      open: () => {
        choose(date);
        show("纪念卡");
      },
    })),
    ...s.value.room.drawings
      .filter((d) => d.finished)
      .map((d) => ({
        date: dayOf(d.finished!),
        key: "a" + d.id,
        label: "美术馆",
        title: d.title,
        open: () => enterRoom(d.id),
      })),
    ...s.value.questions.map((x) => ({
      date: x.day,
      key: "q" + x.id,
      label: "问答",
      title:
        (x.status === "open"
          ? "待回答 · "
          : x.status === "skip"
            ? "已跳过 · "
            : "") + x.body,
      open: () => openQ(x),
    })),
    ...s.value.letters
      .filter((x) => x.due <= s.value.now)
      .map((x) => ({
        date: dayOf(x.due),
        key: "l" + x.id,
        label: "信件",
        title: name(x.uid) + " 写的信",
        open: () => openL(x),
      })),
  ];
  return data.sort((a, b) => b.date.localeCompare(a.date));
});
const visible = computed(() =>
  list.value.filter((x) =>
    filter.value === "日历"
      ? x.date === day.value
      : filter.value === "收藏"
        ? fav(x.key)
        : filter.value === x.label,
  ),
);
function choose(d: string) {
  selected.value = d;
  month.value = d.slice(0, 7);
  filter.value = "日历";
  home.loadDay(d);
}
let touchX = 0, touchY = 0, swiping = false;
const dragX = ref(0);
const dragging = ref(false);
function onTouchStart(e: TouchEvent) {
  touchX = e.touches[0].clientX;
  touchY = e.touches[0].clientY;
  swiping = false;
}
function onTouchMove(e: TouchEvent) {
  const dx = e.touches[0].clientX - touchX;
  const dy = e.touches[0].clientY - touchY;
  if (!swiping && Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.4)
    swiping = true;
  if (swiping) {
    dragging.value = true;
    const limit = page.value ? dx > 0 : dx < 0;
    dragX.value = limit ? dx * 0.55 : dx * 0.12;
  }
}
function onTouchEnd(e: TouchEvent) {
  const dx = e.changedTouches[0].clientX - touchX;
  dragging.value = false;
  dragX.value = 0;
  if (swiping && Math.abs(dx) > 70) {
    if (dx < 0 && !page.value) go(1);
    else if (dx > 0 && page.value) go(0);
  }
  swiping = false;
}
let navDragX = 0;
function navTouchStart(e: TouchEvent) { navDragX = e.touches[0].clientX; }
function navTouchMove(e: TouchEvent) {
  const dx = e.touches[0].clientX - navDragX;
  if (dx > 34 && !page.value) { go(1); navDragX = e.touches[0].clientX; }
  else if (dx < -34 && page.value) { go(0); navDragX = e.touches[0].clientX; }
}
function go(i: number) {
  home.notice = "";
  page.value = i;
  choose(s.value.today);
  window.scrollTo(0, 0);
}
function show(title: string) {
  if (title === "留下这一刻") draftDay.value = day.value;
  panel.value = title;
  text.value = "";
  if (title === "设置") {
    start.value = s.value.couple.start || "";
    meet.value = s.value.couple.meet || "";
  }
  if (title === "心情天气") {
    const m = moods.value.find((x) => x.uid === s.value.me);
    forecast.value = m?.weather ?? 0;
    text.value = m?.body || "";
  }
  if (title === "留下这一刻") {
    const d = entry(s.value.me);
    text.value = d?.body || "";
    file.value = undefined;
    remove.value = false;
    preview.value = d?.photo ? "/api/photos/" + d.photo : "";
  }
  if (title === "写封信") preset(0);
  if (title === "问一问") {
    blind.value = false;
    category.value = "";
  }
  if (title === "和好卡")
    text.value = "刚才是我太着急了，对不起。可以抱抱你吗？";
}
function close() {
  panel.value = "";
  image.value = "";
  if (preview.value.startsWith("blob:")) URL.revokeObjectURL(preview.value);
  preview.value = "";
}
function preset(n: number) {
  const d = n ? shift(s.value.today, n) : dayOf(s.value.now + 86400);
  due.value = d + "T" + display(s.value.now).slice(11);
}
function pick(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  if (f.size > 20 * 1024 ** 2) return home.toast("请选择 20 MB 以内的照片");
  if (preview.value.startsWith("blob:")) URL.revokeObjectURL(preview.value);
  file.value = f;
  preview.value = URL.createObjectURL(f);
  remove.value = false;
}
async function save(
  path: string,
  data?: unknown,
  method = "POST",
  message = "已保存",
) {
  if (await home.send(path, data, method)) {
    close();
    home.toast(message);
    return true;
  }
  return false;
}
function saveDiary() {
  const form = new FormData();
  form.append("body", text.value);
  form.append("remove", String(remove.value));
  if (file.value) form.append("file", file.value);
  return save("diaries/" + day.value, form, "PUT");
}
function erase() {
  if (confirm("删除自己这一天的记录和照片？"))
    save("diaries/" + day.value, undefined, "DELETE", "已删除");
}
function openQ(x: Question) {
  qid.value = x.id;
  show("问答");
  text.value = x.answers.find((a) => a.uid === s.value.me)?.body || "";
}
async function answer(skip = false) {
  if (skip && !confirm("跳过后，双方都不能继续回答这道题。确定吗？")) return;
  if (
    await home.send(
      "questions/" + qid.value,
      skip ? undefined : { body: text.value },
      "PUT",
    )
  ) {
    if (skip) {
      close();
      return;
    }
    home.toast(
      q.value?.status === "done" ? "答案揭晓啦" : "已封存，等对方回答",
    );
    if (q.value?.status !== "done") close();
  }
}
async function draw() {
  const original = text.value;
  try {
    const picked = await api(
      "random?" +
        new URLSearchParams({ category: category.value, exclude: text.value }),
    );
    if (panel.value === "问一问" && text.value === original)
      text.value = picked;
  } catch {
    home.toast("抽题失败，请重试");
  }
}
function openL(x: Letter) {
  lid.value = x.id;
  show("慢递信箱");
  if (!x.seen && x.uid !== s.value.me)
    home.send("letters/" + x.id, undefined, "PUT");
}
function openEvent(x: Interaction) {
  eid.value = x.id;
  show(x.status === "hug" ? "一个抱抱" : "和好回应");
  if (["hug", "accept"].includes(x.status)) animate();
}
async function action(value: string) {
  if (
    (await save(
      "events/" + eid.value,
      { action: value, body: text.value },
      "PUT",
      value === "wait" ? "十分钟后再回应" : "收到了",
    )) &&
    value === "accept"
  )
    animate();
}
function animate() {
  hugging.value = true;
  window.setTimeout(() => (hugging.value = false), 2000);
}
const react = ref<{ uid: number; pose: string; selfPose?: string; at: number } | null>(null);
function doReact(uid: number, pose: string, selfPose?: string) {
  react.value = { uid, pose, selfPose, at: Date.now() };
  window.setTimeout(() => (react.value = null), 3400);
}
async function tap(id: number) {
  if (id === s.value.me)
    return window.setTimeout(() => show("我的角色"), 650);
  show("互动");
}
async function interact(kind: string) {
  const other = 3 - s.value.me;
  close();
  if (kind === "hug") {
    if (!hugging.value && (await home.send("hug"))) {
      navigator.vibrate?.([40, 60, 40]);
      animate();
      home.toast("抱抱已送给" + name(other));
    }
    return;
  }
  if (kind === "tea" || kind === "dance") {
    doReact(other, kind, kind);
    home.toast(kind === "tea" ? "一起喝奶茶啦" : "一起跳舞啦");
    return;
  }
  if (await home.send("interact", { kind })) {
    doReact(other, kind === "kiss" ? "happy" : "pat", kind === "kiss" ? "kiss" : "wave");
    home.toast(
      (kind === "pat" ? "摸了摸" : "亲了") + name(other) + "一下",
    );
  }
}
async function exportCard() {
  let date = day.value,
    parts: { label: string; text: string; photo?: string | null }[] = [];
  if (panel.value === "纪念卡")
    parts = diaries(date).map((d) => ({
      label: name(d.uid),
      text: d.body,
      photo: d.photo,
    }));
  else if (panel.value === "问答" && q.value) {
    date = q.value.day;
    parts = [
      { label: name(q.value.uid) + " 问", text: q.value.body },
      ...q.value.answers.map((a) => ({
        label: name(a.uid) + " · " + display(a.at),
        text: a.body,
      })),
    ];
  } else if (letter.value) {
    date = display(letter.value.due);
    parts = [
      {
        label: name(letter.value.uid) + " 写于 " + display(letter.value.at),
        text: letter.value.body,
      },
    ];
  }
  try {
    image.value = await poster(date, panel.value, parts);
  } catch {
    home.toast("生成失败，请检查照片连接");
  }
}
const alertNames: Record<string, string> = {
  sky: "邀你去看星星",
  heart: "收到了心跳",
  voice: "收到声音便利贴",
  login: "有新设备登录",
  assist: "伴侣申请找回账号",
  question: "有新的提问",
  answer: "有新的回答",
  drawing: "轮到你画啦",
  art: "画作完成啦",
  diary: "日记更新了",
  hug: "收到一个抱抱",
  hug_seen: "抱抱被收下啦",
  pat: "被摸摸头啦",
  kiss: "收到一个亲亲",
  mood: "对方报了心情",
  reply: "消息有回复",
  rps: "猜拳出拳啦",
  capsule: "埋下时光胶囊",
  card: "收到和好卡",
};
async function readAlert(a: { id: number; kind: string }) {
  if (!(await home.send("account/read", { id: String(a.id) }))) return;
  close();
  if (["login", "assist"].includes(a.kind)) show("账号与安全");
  else
    openNotice(
      (
        {
          sky: "星空邀请",
          heart: "心跳",
          voice: "声音便利贴",
          question: "问答",
          answer: "问答",
          drawing: "小屋",
          art: "小屋",
          diary: "双人日记",
          chat: "聊天",
          letter: "信件",
          capsule: "时光胶囊",
          rps: "猜拳奶茶",
        } as Record<string, string>
      )[a.kind] || "今天",
    );
}
async function logout() {
  if (
    confirm("确定退出当前设备吗？未绑定手机号时需要新邀请链接才能重新登录。")
  ) {
    clearInterval(chatTimer); if (await home.send("logout")) location.replace("/");
  }
}
let pendingNotice = "";
function openNotice(section: string) {
  if (!home.state || home.busy) { pendingNotice = section; return; }
  pendingNotice = "";
  close(); chatOpen.value = false;
  if (["星空邀请", "心跳", "声音便利贴"].includes(section))
    return companions.value?.open(section);
  if (section === "聊天") { chatOpen.value = true; chatUnread.value = 0; return; }
  if (section === "账号与安全") return show(section);
  if (["时光胶囊", "猜拳奶茶", "心情天气"].includes(section)) return show(section);
  if (section === "小屋") return enterRoom();
  inside.value = false;
  if (["信件", "问答", "双人日记"].includes(section)) {
    go(1);
    filter.value = section;
  } else go(0);
}
async function onPush(event: MessageEvent) {
  if (
    !["day-open", "day-sync"].includes(event.data?.type) ||
    !home.state ||
    home.busy
  )
    return;
  await home.sync();
  if (event.data.type === "day-open") openNotice(event.data.section);
  else if (pendingNotice) openNotice(pendingNotice);
}
let timer = 0;
let chatTimer = 0;
let clockTimer = 0;
function refresh() {
  if (!document.hidden && home.state && !home.busy) home.sync();
}
onMounted(async () => {
  const pollChat = async () => { if (chatOpen.value || document.hidden || !home.state) return; const r = await fetch(`/api/chat?after=2147483647&limit=1`, { credentials: "include" }).catch(() => null); if (r?.ok) chatUnread.value = (await r.json()).unread || 0; };
  pollChat(); chatTimer = window.setInterval(pollChat, 5000);
  token.value = new URLSearchParams(location.hash.slice(1)).get("invite") || "";
  if (token.value) history.replaceState(null, "", "/");
  await home.sync();
  await nextTick();
  navigator.serviceWorker?.addEventListener("message", onPush);
  const section = new URLSearchParams(location.search).get("notice");
  if (section && !token.value) {
    history.replaceState(null, "", "/");
    openNotice(section);
  }
  timer = window.setInterval(refresh, 20000);
  clockTimer = window.setInterval(() => (clockTick.value = Date.now()), 60000);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("online", refresh);
  window.addEventListener("focus", refresh);
});
watch(
  () => home.state?.me,
  () => {
    close();
    inside.value = false;
    if (home.state) go(0);
  },
);
onUnmounted(() => {
  clearInterval(chatTimer);
  navigator.serviceWorker?.removeEventListener("message", onPush);
  clearInterval(timer);
  clearInterval(clockTimer);
  document.removeEventListener("visibilitychange", refresh);
  window.removeEventListener("online", refresh);
  window.removeEventListener("focus", refresh);
});
watch(chatOpen, open => { if (!open) previewSkin.value = ""; });
</script>
<template>
  <main v-show="!chatOpen" :class="{ guest: !s, today: s && !page, memories: s && page, night }">
    <button v-if="home.error" class="error" @click="home.sync()">
      {{ home.error }}
    </button>
    <template v-if="!s">
      <div class="intro"><img src="./art/logo.png" alt="同一天" /></div>
      <Scene
        :moods="[]"
        :hug="false"
        :mail="false"
        :names="['小熊', '小兔']"
        :me="0"
      />
      <div v-if="!home.ready" class="skeleton" aria-hidden="true">
        <i></i><i></i><i></i>
      </div>
      <section class="welcome" v-if="home.ready">
        <h1>两个城市，同一天</h1>
        <p>把今天的小事，留给彼此。</p>
        <SignIn :invite="token" />
      </section>
    </template>
    <template v-else>
      <header>
        <h1>
          <img class="doodle emblem" :src="emblems[skin]" alt="" />{{ page ? "我们的故事" : "同一天" }}
        </h1>
        <div id="presence" v-show="!page"></div>
        <button
          v-if="s.alerts?.length"
          class="alert-count"
          aria-label="未读消息"
          @click="show('消息')"
        >
          <img class="doodle" src="./art/doodles/letter.svg" alt="" /> {{ s.alerts.length }}
        </button>
        <small v-if="demo">{{ name(s.me) }} · 临时预览</small
        ><button class="icon" aria-label="设置" @click="show('设置')">
          <img class="doodle" src="./art/doodles/gear.svg" alt="" />
        </button>
      </header>
      <Companions
        v-if="s.life"
        ref="companions"
        :inside="inside"
        :memory="!!page"
        @edit="editing = $event"
        @meet="meetRoom"
      />
      <template v-if="!page">
        <section class="hero">
          <div class="love" @click="show('设置')">
            <span class="love-label">{{
              s.couple.start ? "我们已经相爱" : "今天是"
            }}</span>
            <strong>{{
              s.couple.start
                ? days(s.today, s.couple.start) + 1
                : s.today.slice(5).replace("-", " / ")
            }}</strong>
            <span class="love-unit">{{ s.couple.start ? "天" : "" }}</span>
          </div>
          <Scene
            :moods="moods"
            :hug="hugging"
            :mail="!!(pending.length + unread.length)"
            :names="names"
            :me="s.me"
            :react="react"
            :online="live?.online"
            :celebrate="celebrate || perfectDay"
            @tap="tap"
            @enter="immersive = true"
          />
          <p v-if="presence" class="presence"><img class="doodle" src="./art/doodles/heart.svg" alt="" />{{ presence }}</p>
          <p v-if="perfectDay" class="perfect"><img class="doodle" src="./art/doodles/star.svg" alt="" />今天圆满了</p>
          <p class="fortune"><img class="doodle" src="./art/doodles/star.svg" alt="" /> 今日一签 · {{ fortune }}</p>
          <button class="meet" @click="show('设置')">
            <template v-if="meetIn > 0">
              <span>距离下次见面</span>
              <strong>{{ meetIn }}</strong>
              <span>天</span>
              <i class="meet-bar"><b :style="{ width: Math.max(6, 100 - meetIn * 3) + '%' }"></b></i>
            </template>
            <template v-else>
              <img class="doodle" src="./art/doodles/date.svg" alt="" />{{
                meetIn === 0 ? "今天就要见面啦！" : "约定下次见面"
              }}<img class="doodle arrow" src="./art/doodles/arrow.svg" alt="" />
            </template>
          </button>
        </section>
        <div class="moods">
          <button aria-label="回家" @click="enterRoom()">
            <img class="doodle" src="./art/doodles/home.svg" alt="" /><span>回家</span><span
              v-if="
                s.room.drawings.some(
                  (d) => d.status !== 'done' && d.turn === s.me,
                )
              "
              class="turn-dot"
            ></span>
          </button>
          <button class="primary-action" @click="tap(3 - s.me)">
            <img class="doodle" src="./art/doodles/hug.svg" alt="" /><span>送个抱抱</span>
          </button>
          <button @click="show('心情天气')">
            <img class="doodle" src="./art/doodles/mood.svg" alt="" /><span>报个心情</span>
          </button>
          <button class="secondary-action" @click="show('时光胶囊')"><img class="doodle" src="./art/doodles/capsule.svg" alt="" /><span>时光胶囊</span></button>
          <button class="secondary-action" @click="show('猜拳奶茶')"><img class="doodle" src="./art/doodles/tea.svg" alt="" /><span>猜拳奶茶</span></button>
          <button class="secondary-action" @click="show('我们的回顾')"><img class="doodle" src="./art/doodles/camera.svg" alt="" /><span>我们的回顾</span></button>
          <button @click="companions?.open('声音日记')">
            <img class="doodle" src="./art/doodles/voice.svg" alt="" /><span>声音日记</span>
          </button>
        </div>
        <div class="shortcuts">
          <button v-for="sc in shortcuts" :key="sc.label" @click="companions?.open(sc.label)">
            <img class="doodle" :src="sc.icon" alt="" /><span>{{ sc.label }}</span>
          </button>
        </div>
        <p class="note" v-for="m in moods.filter((m) => m.body)" :key="m.uid">
          {{ name(m.uid) }} · {{ m.body }}
        </p>
        <div class="between">
          <h2>今天的我们</h2>
          <small>{{ s.today.replaceAll("-", " . ") }}</small>
        </div>
        <div class="pair">
          <button
            v-for="u in s.users"
            :key="u.id"
            class="polaroid"
            @click="
              entry(u.id)
                ? show('纪念卡')
                : u.id === s.me
                  ? show('留下这一刻')
                  : tap(u.id)
            "
          >
            <div :class="['shot', { written: entry(u.id) }]">
              <img
                v-if="entry(u.id)?.photo"
                :src="'/api/photos/' + entry(u.id)?.photo"
                alt="当天照片"
              />
              <template v-else-if="entry(u.id)">{{
                entry(u.id)?.body
              }}</template>
              <template v-else-if="s.me === u.id"
                ><img class="doodle prop-icon" src="./art/doodles/camera.svg" alt="" />留下今天</template
              >
              <template v-else
                ><img class="doodle prop-icon" src="./art/doodles/heart.svg" alt="" />等{{
                  u.name
                }}来</template
              >
            </div>
            <b>{{ u.name }}</b>
          </button>
        </div>
        <section
          class="inbox"
          v-if="s.events.length + pending.length + unread.length"
        >
          <button v-for="e in s.events" :key="e.id" @click="openEvent(e)">
            <img class="doodle" :src="e.status === 'hug' ? heartArt : mendArt" alt="" />{{
              e.status === "hug"
                ? "收到一个抱抱"
                : e.status === "pending"
                  ? e.uid === s.me
                    ? "等待对方回应"
                    : "收到一张和好卡"
                  : "和好卡有了回应"
            }}<img class="doodle arrow" src="./art/doodles/arrow.svg" alt="" />
          </button>
          <button v-for="l in unread" :key="'l' + l.id" @click="openL(l)">
            <img class="doodle" src="./art/doodles/letter.svg" alt="" />有一封信等你拆开<img class="doodle arrow" src="./art/doodles/arrow.svg" alt="" />
          </button>
          <button
            v-for="item in pending.slice(0, expanded ? undefined : 2)"
            :key="'q' + item.id"
            @click="openQ(item)"
          >
            <img class="doodle" src="./art/doodles/question.svg" alt="" /><span>{{ item.body }}</span
            ><img class="doodle arrow" src="./art/doodles/arrow.svg" alt="" />
          </button>
          <button v-if="pending.length > 2" @click="expanded = !expanded">
            {{ expanded ? "收起" : "展开全部 " + pending.length + " 个问题" }}
          </button>
        </section>
        <div class="actions">
          <button @click="show('问一问')">
            <img class="doodle" src="./art/doodles/question.svg" alt="" />问一问</button
          ><button @click="show('写封信')">
            <img class="doodle" src="./art/doodles/letter.svg" alt="" />写封信</button
          ><button @click="card ? openEvent(card) : show('和好卡')">
            <img class="doodle" src="./art/doodles/mend.svg" alt="" />和好卡
          </button>
        </div>
        <button v-if="future.length" class="link" @click="show('已封存')">
          已封存 {{ future.length }} 封信 ›
        </button>
      </template>
      <template v-else>
        <div class="tabs" role="group" aria-label="回忆分类">
          <button
            v-for="(tab,index) in ['日历', '双人日记', '问答', '信件', '收藏']"
            :key="tab"
            :aria-pressed="filter === tab"
            :class="{ active: filter === tab }"
            @click="filter = tab"
          >
            <component :is="memoryIcons[index]" aria-hidden="true" />{{ tab }}
          </button>
        </div>
        <div class="memory-entries">
          <button @click="show('照片墙')"><Images class="skin-icon" aria-hidden="true" /><img class="crayon small" src="./art/crayon/review.png" alt="" /><span>照片墙</span></button>
          <button @click="show('愿望清单')"><Star class="skin-icon" aria-hidden="true" /><img class="crayon small" src="./art/crayon/mood.png" alt="" /><span>愿望清单</span></button>
        </div>
        <template v-if="filter === '日历'">
          <section class="calendar" :class="'cal-' + calBg">
            <div class="rings" aria-hidden="true">
              <i v-for="n in 8" :key="n" />
            </div>
            <div class="between">
              <button
                aria-label="上个月"
                @click="choose(shift(month + '-01', -1))"
              >
                <Sketch name="返回" /></button
              ><b>{{ month.replace("-", " 年 ") }} 月</b
              ><button
                aria-label="下个月"
                :disabled="month >= s.today.slice(0, 7)"
                @click="choose(shift(month + '-01', 1))"
              >
                <Sketch name="前进" />
              </button>
            </div>
            <div class="cal-dots"><button v-for="b in calBgs" :key="b" :class="{ on: calBg === b }" :aria-label="b" @click="setCalBg(b)"></button></div>
            <div class="grid">
              <small v-for="w in '一二三四五六日'" :key="w">{{ w }}</small>
              <button
                v-for="(d, i) in grid(month)"
                :key="i"
                :disabled="!d || d > s.today"
                :class="{ selected: d === day }"
                :aria-pressed="d === day"
                :aria-label="d || undefined"
                @click="choose(d)"
              >
                {{ d ? Number(d.slice(-2)) : "" }}
                <span v-if="d"
                  ><i
                    v-for="r in diaries(d)"
                    :key="r.uid"
                    :class="'dot' + r.uid"
                  ></i
                  ><i v-if="s.moods.some((m) => m.day === d)" class="dot3"></i
                  ><i
                    v-if="list.some((x) => x.date === d && x.label === '问答')"
                    class="dot4"
                  ></i
                ></span>
              </button>
            </div>
            <div class="legend">
              <small v-for="(label, i) in [...names, '心情', '问答']" :key="i"
                ><i :class="'dot' + (i + 1)" />{{ label }}</small
              >
            </div>
          </section>
          <div class="between">
            <button class="link" @click="choose(shift(s.today, -12))">
              <Sketch name="去年" />去年的今天</button
            ><button class="link" @click="choose(s.today)">
              <Sketch name="日历" />回到今天
            </button>
          </div>
          <div class="between">
            <h2 class="day-title">{{ day.replaceAll("-", " . ") }}</h2>
            <button class="link" @click="show('留下这一刻')">
              <Sketch name="补记" />{{ entry(s.me) ? "编辑记录" : "补记一天" }}
            </button>
          </div>
          <p v-for="m in s.moods.filter((m) => m.day === day)" :key="m.uid">
            {{ name(m.uid) }} · <Sketch :name="'天气' + m.weather" />{{
              weather[m.weather]
            }}
            {{ m.body }}
          </p>
        </template>
        <div v-else-if="visible.length" class="chapter">
          <b>{{ filter }} · {{ visible.length }}</b>
        </div>
        <div class="timeline">
          <button v-for="item in visible" :key="item.key" @click="item.open()">
            <div class="story-label">
              <Sketch :name="item.label" /><b>{{ item.label }}</b
              ><small>{{ item.date.replaceAll("-", " . ") }}</small
              ><Sketch v-if="fav(item.key)" name="收藏" filled /><Sketch
                name="前进"
              />
            </div>
            <span>{{ item.title }}</span>
            <div class="prints" v-if="item.label === '双人日记'">
              <template v-for="r in diaries(item.date)" :key="r.uid"
                ><img
                  v-if="r.photo"
                  :src="'/api/photos/' + r.photo"
                  loading="lazy"
                  alt="日记照片"
              /></template>
            </div>
          </button>
        </div>
        <button class="link" @click="home.loadEarlier()">加载更早的记录</button>
        <div v-if="!visible.length" class="empty">
          <img src="./art/empty-book.jpg" alt="" /><b>{{ emptyText[filter] }}</b>
        </div>
      </template>
      <div v-if="worldConfirm" class="world-confirm" @click.self="worldConfirm = false">
        <section>
          <h2>进入我们的世界？</h2>
          <p>全屏陪小熊和小兔待一会儿。</p>
          <button class="primary" @click="confirmWorld">进入</button>
          <label><input type="checkbox" v-model="noRemind" /> 以后不再提示</label>
          <button class="link" @click="worldConfirm = false">先不进</button>
        </section>
      </div>
      <Transition name="world">
        <div v-if="immersive" class="world">
          <Scene
            class="world-scene"
            :moods="moods"
            :hug="hugging"
            :mail="false"
            :names="names"
            :me="s.me"
            :react="react"
            :online="live?.online"
            :celebrate="celebrate || perfectDay"
            @tap="tap"
          />
          <button class="world-exit" @click="immersive = false">回到今天 ✕</button>
          <p class="world-hint">点一点我们，陪你待一会儿</p>
        </div>
      </Transition>
      <Teleport to="body"><Chat v-if="chatOpen" @preview-skin="previewSkin = $event" @exit="chatOpen = false" /></Teleport>
      <Teleport to="body"><nav v-if="!panel && !inside && !immersive && !companions?.page">
        <button :class="{ active: !page && !chatOpen }" @click="chatOpen = false; go(0)">
          <img class="doodle nav-doodle" src="./art/doodles/home.svg" alt="" />今天</button
        ><button :class="{ active: chatOpen }" @click="chatOpen = true; chatUnread = 0">
          <span class="nav-chat"><img class="doodle nav-doodle" src="./art/doodles/chat.svg" alt="" /><i v-if="chatUnread" class="red-dot">{{ chatUnread }}</i></span>聊天</button
        ><button :class="{ active: page && !chatOpen }" @click="chatOpen = false; go(1)">
          <img class="doodle nav-doodle" src="./art/doodles/book.svg" alt="" />回忆
        </button>
      </nav></Teleport>
      <Room
        v-if="inside"
        :initial="artwork"
        :editing="editing"
        @life="(section, spot) => companions?.open(section, spot)"
        :hug="hugging || meeting"
        @tap="tap"
        @exit="inside = false"
        @mail="unread.length ? openL(unread[0]) : show('写封信')"
        @book="
          inside = false;
          go(1);
        "
      />
      <div v-if="panel" class="overlay" @click.self="close">
        <section class="sheet" role="dialog" :aria-label="panel">
          <div class="between">
            <h2>
              <Sketch :name="image ? '保存图片' : panel" />{{
                image ? "保存图片" : panel
              }}
            </h2>
            <button class="icon" @click="close" aria-label="关闭">
              <Sketch name="关闭" />
            </button>
          </div>
          <fieldset :disabled="home.busy">
            <template v-if="image"
              ><img :src="image" alt="纪念卡预览" /><a
                :href="image"
                class="primary"
                download="同一天.png"
                >下载纪念卡</a
              ><small>也可以长按图片保存</small></template
            >
            <template v-else>
              <Security v-if="panel === '账号与安全'" />
              <template v-else-if="panel === '消息'">
                <p v-if="!s.alerts.length">已经看完啦</p>
                <button
                  class="alert-line"
                  v-for="a in s.alerts"
                  :key="a.id"
                  @click="readAlert(a)"
                >
                  {{ alertNames[a.kind] || "新消息" }}
                  <small>{{
                    new Date(a.at * 1000).toLocaleString("zh-CN")
                  }}</small>
                </button>
              </template>
              <template v-else-if="panel === '时光胶囊'">
                <Play :life="s.life" :names="names" tab="capsule" />
              </template>
              <template v-else-if="panel === '猜拳奶茶'">
                <Play :life="s.life" :names="names" tab="game" />
              </template>
              <template v-else-if="panel === '我们的回顾'">
                <Play :life="s.life" :names="names" tab="review" />
              </template>
              <template v-else-if="panel === '照片墙'"><PhotoWall /></template>
              <template v-else-if="panel === '愿望清单'"><WishList /></template>
              <template v-else-if="panel === '我的角色'">
                <CharacterPreview />
                <button class="primary" @click="show('心情天气')">报个心情</button>
              </template>
              <template v-else-if="panel === '设置'">
                <button class="alert-line" @click="show('账号与安全')">
                  账号与安全 <span>›</span>
                </button>
                <label
                  >相爱第一天<input type="date" :max="s.today" v-model="start"
                /></label>
                <label>下次见面<input type="date" v-model="meet" /></label>
                <button
                  class="primary"
                  @click="
                    save(
                      'dates',
                      { start: start || null, meet: meet || null },
                      'PUT',
                    )
                  "
                >
                  保存日期
                </button>
                <label
                  >我所在的城市（只存在这台手机，不获取定位）<input
                    v-model="city"
                    placeholder="比如：深圳"
                /></label>
                <button class="primary" @click="saveCity">保存城市</button>
                <PushSettings />
                <button class="alert-line" @click="show('我的角色')">
                  我的角色（选角与服装） <span>›</span>
                </button>                <p>
                  点击自己的小动物设置心情，点击对方送出抱抱。所有日期按北京时间计算。
                </p>
                <button class="link" @click="logout">
                  退出{{ name(s.me) }}的账号
                </button>
              </template>
              <template v-if="panel === '互动'">
                <p>想对{{ name(3 - s.me) }}做什么？</p>
                <div class="choices">
                  <button @click="interact('hug')">抱抱</button>
                  <button @click="interact('pat')">摸摸头</button>
                  <button @click="interact('kiss')">亲亲</button>
                  <button @click="interact('tea')">喂奶茶</button>
                  <button @click="interact('dance')">一起跳舞</button>
                </div>
              </template>
              <template v-if="panel === '心情天气'">
                <div class="choices">
                  <button
                    v-for="(w, i) in weather"
                    :key="w"
                    :class="{ active: forecast === i }"
                    @click="forecast = i"
                  >
                    <Sketch :name="'天气' + i" /> {{ w }}
                  </button>
                </div>
                <input
                  v-model="text"
                  maxlength="80"
                  placeholder="再说一句吧（选填）"
                />
                <button
                  class="primary"
                  @click="
                    save('mood', { weather: forecast, body: text }, 'PUT')
                  "
                >
                  <Sketch name="心情天气" />更新心情
                </button>
              </template>
              <template v-if="panel === '留下这一刻'">
                <small>{{ day }} · {{ name(s.me) }}</small>
                <img
                  v-if="preview"
                  :src="preview"
                  alt="已选择照片，保存后查看"
                />
                <button
                  v-if="preview"
                  class="link"
                  @click="
                    file = undefined;
                    remove = true;
                    preview = '';
                  "
                >
                  移除照片
                </button>
                <label class="upload"
                  ><Sketch name="照片" />
                  {{ preview ? "更换照片" : "拍照或从相册选择"
                  }}<input hidden type="file" accept="image/*" @change="pick"
                /></label>
                <textarea
                  v-model="text"
                  maxlength="500"
                  placeholder="今天有什么想一起记住的？"
                ></textarea>
                <button
                  class="primary"
                  :disabled="!text.trim() && !preview"
                  @click="saveDiary"
                >
                  保存这一天
                </button>
                <button class="link" v-if="entry(s.me)" @click="erase">
                  删除我的记录
                </button>
              </template>
              <template v-if="panel === '纪念卡'">
                <small>{{ day }}</small>
                <article v-for="r in diaries(day)" :key="r.uid">
                  <b>{{ name(r.uid) }}</b><img
                    v-if="r.photo"
                    :src="'/api/photos/' + r.photo"
                    alt="日记照片"
                  />
                  <p>{{ r.body }}</p>
                </article>
                <button class="link" @click="show('留下这一刻')">
                  {{ entry(s.me) ? "编辑我的记录" : "添加我的记录" }}
                </button>
              </template>
              <template v-if="panel === '问一问'">
                <div class="choices">
                  <button :class="{ active: !blind }" @click="blind = false">
                    我问你答</button
                  ><button :class="{ active: blind }" @click="blind = true">
                    默契问答
                  </button>
                </div>
                <p v-if="blind">两人都回答后，才能看到彼此的答案。</p>
                <textarea
                  v-model="text"
                  maxlength="500"
                  placeholder="想问对方什么？"
                ></textarea>
                <div class="between">
                  <select v-model="category" aria-label="分类">
                    <option value="">全部分类</option>
                    <option v-for="c in s.categories" :key="c">
                      {{ c }}
                    </option></select
                  ><button class="link" @click="draw">
                    <Sketch name="随机" />随机抽题
                  </button>
                </div>
                <button
                  class="primary"
                  :disabled="!text.trim()"
                  @click="
                    save(
                      'questions',
                      { body: text, blind },
                      'POST',
                      '问题已寄出',
                    )
                  "
                >
                  <Sketch name="发送" />送出问题
                </button>
              </template>
              <template v-if="panel === '问答' && q">
                <small
                  >{{ q.day }} · {{ q.blind ? "默契问答" : "我问你答" }}</small
                >
                <article>
                  <b>{{ name(q.uid) }} 问</b>
                  <p>{{ q.body }}</p>
                </article>
                <template v-if="q.status === 'done'"
                  ><article class="unfold" v-for="a in q.answers" :key="a.uid">
                    <b>{{ name(a.uid) }} 答</b>
                    <p>{{ a.body }}</p>
                    <small>{{ display(a.at) }}</small>
                  </article></template
                >
                <p v-else-if="q.status === 'skip'">已跳过</p>
                <template v-else-if="q.blind || q.uid !== s.me">
                  <p v-if="q.blind">
                    <Sketch name="保密" />
                    双方提交后揭晓，此前可以修改自己的答案。
                  </p>
                  <textarea
                    v-model="text"
                    maxlength="500"
                    placeholder="写下你的答案"
                  ></textarea>
                  <button
                    class="primary"
                    :disabled="!text.trim()"
                    @click="answer()"
                  >
                    {{ q.answers.length ? "修改答案" : "提交答案" }}
                  </button>
                  <div class="between">
                    <button class="link" @click="close">稍后再答</button
                    ><button class="link" @click="answer(true)">
                      跳过问题
                    </button>
                  </div>
                </template>
                <p v-else>等待对方回答</p>
              </template>
              <template v-if="panel === '写封信'">
                <textarea
                  v-model="text"
                  maxlength="3000"
                  rows="7"
                  :placeholder="'亲爱的' + name(3 - s.me) + '，'"
                ></textarea>
                <div class="choices">
                  <button v-for="n in [0, 1, 12]" :key="n" @click="preset(n)">
                    {{ n === 0 ? "明天" : n === 1 ? "一个月后" : "一年后" }}
                  </button>
                </div>
                <label
                  >送达时间 · 北京时间<input
                    type="datetime-local"
                    v-model="due"
                /></label>
                <button
                  class="primary"
                  :disabled="!text.trim() || !due"
                  @click="panel = '信件预览'"
                >
                  预览信件
                </button>
              </template>
              <template v-if="panel === '信件预览'">
                <article>
                  <p>{{ text }}</p>
                  <b>—— {{ name(s.me) }}</b>
                </article>
                <small>{{ due.replace("T", " ") }} 送达</small>
                <button
                  class="primary"
                  @click="
                    save(
                      'letters',
                      { body: text, due: Date.parse(due + ':00+08:00') / 1000 },
                      'POST',
                      '信已封存',
                    )
                  "
                >
                  <Sketch name="信件" />封存这封信
                </button>
                <button class="link" @click="panel = '写封信'">继续编辑</button>
              </template>
              <template v-if="panel === '已封存'"
                ><button
                  class="link"
                  v-for="l in future"
                  :key="l.id"
                  @click="openL(l)"
                >
                  {{ display(l.due) }} 送达 ›
                </button></template
              >
              <template v-if="panel === '慢递信箱' && letter">
                <article class="unfold">
                  <Sketch name="信件" />
                  <p>{{ letter.body }}</p>
                  <b>—— {{ name(letter.uid) }}</b>
                </article>
                <small
                  >写于 {{ display(letter.at) }}<br />送达
                  {{ display(letter.due) }}</small
                >
                <button
                  v-if="letter.due > s.now"
                  class="link"
                  @click="
                    save('letters/' + letter.id, undefined, 'DELETE', '已撤回')
                  "
                >
                  撤回这封信
                </button>
              </template>
              <template v-if="panel === '和好卡'">
                <textarea v-model="text" maxlength="500"></textarea>
                <button
                  class="link"
                  @click="text = '我们慢慢说，好吗？我想听听你的感受。'"
                >
                  换一句温柔的话
                </button>
                <button
                  class="primary"
                  :disabled="!text.trim()"
                  @click="save('cards', { body: text }, 'POST', '和好卡已送出')"
                >
                  <Sketch name="和好卡" />送出和好卡
                </button>
              </template>
              <template
                v-if="event && (panel === '和好回应' || panel === '一个抱抱')"
              >
                <Scene
                  v-if="['hug', 'accept'].includes(event.status)"
                  :moods="[]"
                  passive
                  :hug="true"
                  :mail="false"
                  :names="names"
                  :me="s.me"
                />
                <article v-if="event.body">
                  <p>{{ event.body }}</p>
                </article>
                <template v-if="event.status === 'pending'">
                  <p v-if="event.until > s.now">
                    给彼此一点时间，{{ display(event.until) }} 后再回应。
                  </p>
                  <p v-else-if="event.uid === s.me">等待对方回应</p>
                  <template v-else>
                    <button class="primary" @click="action('accept')">
                      好啦，抱抱我
                    </button>
                    <button class="link" @click="action('wait')">
                      再让我冷静十分钟
                    </button>
                    <textarea
                      v-model="text"
                      maxlength="500"
                      placeholder="我想说几句话"
                    ></textarea>
                    <button
                      class="link"
                      :disabled="!text.trim()"
                      @click="action('reply')"
                    >
                      发送文字回应
                    </button>
                  </template></template
                >
                <template v-else
                  ><p>
                    {{
                      event.reply ||
                      (event.status === "hug"
                        ? name(3 - s.me) + " 给你一个抱抱"
                        : "我们和好啦")
                    }}
                  </p>
                  <button class="primary" @click="action('seen')">
                    收下
                  </button></template
                >
              </template>
              <div class="between" v-if="canSave">
                <button
                  class="link"
                  @click="
                    home.send(
                      'favorites/' + target + '?active=' + !fav(target),
                      undefined,
                      'PUT',
                    )
                  "
                >
                  <Sketch name="收藏" :filled="fav(target)" />{{
                    fav(target) ? "已收藏" : "收藏"
                  }}</button
                ><button class="link" @click="exportCard">
                  <Sketch name="下载" />导出纪念卡
                </button>
              </div>
            </template>
          </fieldset>
        </section>
      </div>
    </template>
    <footer v-if="filing" class="filing">
      <a
        href="https://beian.miit.gov.cn/"
        target="_blank"
        rel="noopener noreferrer"
        >{{ filing }}</a
      >
    </footer>
    <div class="toast" v-if="home.notice" role="status">{{ home.notice }}</div>
  </main>
</template>

<style scoped>
.alert-count {
  background: #ffe4cd;
  color: #923f28;
  padding: 5px 10px;
  border-radius: 18px;
  margin-left: auto;
}
.alert-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 14px 8px;
  border-bottom: 1px dashed #dbb693;
}

.filing {
  text-align: center;
  font-size: 12px;
  padding: 16px 0 calc(12px + env(safe-area-inset-bottom));
}
.presence { text-align: center; margin: 8px 0 0; font-weight: 800; color: #b94f40; }
.perfect {
  text-align: center; margin: 8px auto 0; width: fit-content;
  padding: 6px 18px; border-radius: 999px; font-weight: 900; color: #fff;
  background: linear-gradient(90deg, #e07a5f, #b94f40);
  box-shadow: 0 6px 16px #b94f4055;
  animation: perfect-pop 0.6s cubic-bezier(0.34, 1.56, 0.64, 1);
}
@keyframes perfect-pop { from { transform: scale(0.6); opacity: 0; } }
.shortcuts { display: flex; gap: 10px; overflow-x: auto; padding: 4px 2px 10px; scrollbar-width: none; }
.shortcuts::-webkit-scrollbar { display: none; }
.shortcuts button {
  flex: none; display: grid; gap: 4px; justify-items: center;
  padding: 12px 16px; border-radius: 20px; font-weight: 800;
  background: #fff8ee; border: 1.5px solid #e3c9ae; color: #6b4f3a;
}
.shortcuts span { font-size: 22px; }
.memory-entries { display: flex; gap: 10px; margin: 10px 0; }
.memory-entries button {
  flex: 1; padding: 13px; border-radius: 18px; font-weight: 900;
  background: #fff8ee; border: 1.5px solid #e3c9ae; color: #6b4f3a;
}
.filing a {
  color: #765847;
  text-decoration: none;
}

/* crayon frameless buttons */
.moods { display: grid !important; grid-template-columns: repeat(12, 1fr) !important; gap: 6px 2px !important; background: none !important; border: 0 !important; box-shadow: none !important; padding: 6px 0 2px !important; }
.moods button { grid-column: span 4; display: flex !important; flex-direction: column; align-items: center; gap: 3px; background: none !important; border: 0 !important; box-shadow: none !important; padding: 6px 0 !important; color: #6b4f3a !important; font-weight: 900; font-size: 15px; transition: transform 0.15s; }
.moods button.secondary-action, .moods button:nth-child(n+4) { grid-column: span 3; font-size: 13px; }
.moods button:active, .shortcuts button:active, .memory-entries button:active { transform: scale(0.94); }
.moods img.crayon { width: 64px !important; height: 64px !important; object-fit: contain; filter: drop-shadow(0 3px 4px rgba(140,90,40,0.25)); }
.moods img.crayon.hug-icon { width: 76px !important; height: 76px !important; }
.moods img.crayon.small { width: 52px !important; height: 52px !important; }
.moods .primary-action { background: none !important; color: #b94f40 !important; }
.shortcuts { display: grid !important; grid-template-columns: repeat(4, 1fr); gap: 2px; overflow: visible !important; padding: 8px 0 4px !important; }
.shortcuts button { background: none !important; border: 0 !important; box-shadow: none !important; padding: 4px 0 !important; display: flex; flex-direction: column; align-items: center; gap: 3px; color: #6b4f3a; font-weight: 800; font-size: 12px; transition: transform 0.15s; }
.shortcuts img.sc-icon { width: 48px; height: 48px; object-fit: contain; filter: drop-shadow(0 3px 4px rgba(140,90,40,0.22)); }
.memory-entries button { background: none !important; border: 0 !important; box-shadow: none !important; display: flex; flex-direction: column; align-items: center; gap: 3px; color: #6b4f3a; font-weight: 900; transition: transform 0.15s; }
.memory-entries img.crayon.small { width: 52px; height: 52px; object-fit: contain; }
nav img.nav-icon { width: 24px !important; height: 24px !important; object-fit: contain; }
</style>
