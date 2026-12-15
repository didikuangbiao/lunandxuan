<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted, watch } from "vue";
import {
  Settings,
  Heart,
  House,
  BookHeart,
  Mail,
  MailOpen,
  Send,
  HeartHandshake,
  Camera,
  ChevronRight,
  ChevronLeft,
  MessageCircleQuestion,
  Shuffle,
  Star,
  Download,
  X,
  CalendarDays,
  ImagePlus,
  LockKeyhole,
  Sun,
  NotebookPen,
} from "lucide-vue-next";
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
const home = useHome();
const s = computed(() => home.state!);
const page = ref(0),
  panel = ref(""),
  selected = ref(""),
  filter = ref("日历"),
  month = ref("");
const draftDay = ref("");
const day = computed(() =>
  panel.value === "留下这一刻"
    ? draftDay.value
    : page.value
      ? selected.value
      : s.value.today,
);
const demo = location.hostname === "127.0.0.1" && location.port === "8035";
const names = computed(() => s.value.users.map((x) => x.name));
const name = (id: number) => names.value[id - 1];
const moods = computed(() =>
  s.value.moods.filter((m) => m.day === s.value.today),
);
const weather = [
  "☀️ 晴天",
  "🌤️ 晴间多云",
  "☁️ 阴天",
  "🌧️ 小雨",
  "⛈️ 暴雨",
  "🌈 彩虹",
  "🌙 想你了",
];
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
const meetIn = computed(() =>
  s.value.couple.meet ? days(s.value.couple.meet, s.value.today) : -1,
);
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
async function tap(id: number) {
  if (id === s.value.me) return show("心情天气");
  if (await home.send("hug")) {
    animate();
    home.toast("抱抱已送给" + name(id));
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
async function login() {
  const t = token.value.trim().split("#invite=").pop();
  if (t && (await home.send("login", { token: t }))) token.value = "";
}
async function logout() {
  if (confirm("退出后需要新的邀请链接。确定退出吗？")) {
    await home.send("logout");
    location.replace("/");
  }
}
let timer = 0;
function refresh() {
  if (!document.hidden && home.state && !home.busy) home.sync();
}
onMounted(async () => {
  token.value = new URLSearchParams(location.hash.slice(1)).get("invite") || "";
  if (token.value) history.replaceState(null, "", "/");
  await home.sync();
  timer = window.setInterval(refresh, 20000);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("online", refresh);
});
watch(
  () => home.state?.me,
  () => {
    close();
    if (home.state) go(0);
  },
);
onUnmounted(() => {
  clearInterval(timer);
  document.removeEventListener("visibilitychange", refresh);
  window.removeEventListener("online", refresh);
});
</script>
<template>
  <main :class="{ guest: !s }">
    <button v-if="home.error" class="error" @click="home.sync()">
      {{ home.error }}
    </button>
    <template v-if="!s">
      <div class="intro"><Heart fill="currentColor" /> 同一天</div>
      <Scene
        :moods="[]"
        :hug="false"
        :mail="false"
        :names="['小熊', '小兔']"
        :me="0"
      />
      <section class="welcome" v-if="home.ready">
        <h1>两个城市，同一天</h1>
        <p>把今天的小事，留给彼此。</p>
        <form @submit.prevent="login">
          <input
            v-model="token"
            type="password"
            autocomplete="off"
            placeholder="粘贴专属邀请链接"
            aria-label="邀请链接"
          />
          <button class="primary" :disabled="!token || home.busy">
            <MailOpen /> 打开我们的小家
          </button>
        </form>
        <small>仅限两人进入 · 邀请链接使用一次后失效</small>
      </section>
    </template>
    <template v-else>
      <header>
        <h1>
          <Heart fill="currentColor" />{{ page ? "我们的故事" : "同一天" }}
        </h1>
        <small v-if="demo">本机体验 · 数据临时保存</small
        ><button class="icon" aria-label="设置" @click="show('设置')">
          <Settings />
        </button>
      </header>
      <template v-if="!page">
        <section class="hero">
          <div class="love" @click="show('设置')">
            {{ s.couple.start ? "我们已经相爱" : "今天是" }}
            <strong>{{
              s.couple.start
                ? days(s.today, s.couple.start) + 1
                : s.today.slice(5).replace("-", " / ")
            }}</strong>
            {{ s.couple.start ? "天" : "" }}
          </div>
          <Scene
            :moods="moods"
            :hug="hugging"
            :mail="!!(pending.length + unread.length)"
            :names="names"
            :me="s.me"
            @tap="tap"
          />
          <button class="meet" @click="show('设置')">
            <CalendarDays :size="16" />{{
              meetIn < 0
                ? "约定下次见面"
                : meetIn === 0
                  ? "今天就要见面啦！"
                  : "距离下次见面还有 " + meetIn + " 天"
            }}<ChevronRight :size="15" />
          </button>
        </section>
        <div class="moods">
          <button v-for="u in s.users" :key="u.id" @click="tap(u.id)">
            {{
              moods.find((m) => m.uid === u.id)?.body ||
              (u.id === s.me ? "报个心情" : "送个抱抱")
            }}
          </button>
        </div>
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
              <template v-else-if="s.me === u.id"><Camera />留下今天</template>
              <template v-else><Heart />等{{ u.name }}来</template>
            </div>
            <b>{{ u.name }}</b>
          </button>
        </div>
        <section
          class="inbox"
          v-if="s.events.length + pending.length + unread.length"
        >
          <button v-for="e in s.events" :key="e.id" @click="openEvent(e)">
            <HeartHandshake />{{
              e.status === "hug"
                ? "收到一个抱抱"
                : e.status === "pending"
                  ? e.uid === s.me
                    ? "等待对方回应"
                    : "收到一张和好卡"
                  : "和好卡有了回应"
            }}<ChevronRight />
          </button>
          <button v-for="l in unread" :key="'l' + l.id" @click="openL(l)">
            <Mail />有一封信等你拆开<ChevronRight />
          </button>
          <button
            v-for="item in pending.slice(0, expanded ? undefined : 2)"
            :key="'q' + item.id"
            @click="openQ(item)"
          >
            <MessageCircleQuestion /><span>{{ item.body }}</span
            ><ChevronRight />
          </button>
          <button v-if="pending.length > 2" @click="expanded = !expanded">
            {{ expanded ? "收起" : "展开全部 " + pending.length + " 个问题" }}
          </button>
        </section>
        <div class="actions">
          <button @click="show('问一问')">
            <MessageCircleQuestion />问一问</button
          ><button @click="show('写封信')"><Mail />写封信</button
          ><button @click="card ? openEvent(card) : show('和好卡')">
            <HeartHandshake />和好卡
          </button>
        </div>
        <button v-if="future.length" class="link" @click="show('已封存')">
          已封存 {{ future.length }} 封信 ›
        </button>
      </template>
      <template v-else>
        <div class="tabs">
          <button
            v-for="tab in ['日历', '双人日记', '问答', '信件', '收藏']"
            :key="tab"
            :class="{ active: filter === tab }"
            @click="filter = tab"
          >
            {{ tab }}
          </button>
        </div>
        <template v-if="filter === '日历'">
          <section class="calendar">
            <div class="between">
              <button
                aria-label="上个月"
                @click="choose(shift(month + '-01', -1))"
              >
                <ChevronLeft /></button
              ><b>{{ month.replace("-", " 年 ") }} 月</b
              ><button
                aria-label="下个月"
                :disabled="month >= s.today.slice(0, 7)"
                @click="choose(shift(month + '-01', 1))"
              >
                <ChevronRight />
              </button>
            </div>
            <div class="grid">
              <small v-for="w in '一二三四五六日'" :key="w">{{ w }}</small>
              <button
                v-for="(d, i) in grid(month)"
                :key="i"
                :disabled="!d || d > s.today"
                :class="{ selected: d === day }"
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
            <small
              >🟠 {{ names[0] }}　🩷 {{ names[1] }}　🟢 心情　🔵 问答</small
            >
          </section>
          <div class="between">
            <button class="link" @click="choose(shift(s.today, -12))">
              去年的今天</button
            ><button class="link" @click="choose(s.today)">回到今天</button>
          </div>
          <div class="between">
            <h2>{{ day }}</h2>
            <button class="link" @click="show('留下这一刻')">
              <NotebookPen />{{ entry(s.me) ? "编辑记录" : "补记一天" }}
            </button>
          </div>
          <p v-for="m in s.moods.filter((m) => m.day === day)" :key="m.uid">
            {{ name(m.uid) }} · {{ weather[m.weather] }} {{ m.body }}
          </p>
        </template>
        <div class="timeline">
          <button v-for="item in visible" :key="item.key" @click="item.open()">
            <small
              >{{ item.date }}　{{ item.label }}
              {{ fav(item.key) ? "★" : "" }}</small
            ><span>{{ item.title }}</span>
            <div v-if="item.label === '双人日记'">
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
        <div v-if="!visible.length" class="empty">
          <BookHeart />这里还没有故事
        </div>
      </template>
      <nav>
        <button :class="{ active: !page }" @click="go(0)"><House />今天</button
        ><button :class="{ active: page }" @click="go(1)">
          <BookHeart />回忆
        </button>
      </nav>
      <div v-if="panel" class="overlay" @click.self="close">
        <section class="sheet" role="dialog" :aria-label="panel">
          <div class="between">
            <h2>{{ image ? "保存图片" : panel }}</h2>
            <button class="icon" @click="close" aria-label="关闭"><X /></button>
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
              <template v-if="panel === '设置'">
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
                <p>
                  点击自己的小动物设置心情，点击对方送出抱抱。所有日期按北京时间计算。
                </p>
                <button class="link" @click="logout">
                  退出{{ name(s.me) }}的账号
                </button>
              </template>
              <template v-if="panel === '心情天气'">
                <div class="choices">
                  <button
                    v-for="(w, i) in weather"
                    :key="w"
                    :class="{ active: forecast === i }"
                    @click="forecast = i"
                  >
                    {{ w }}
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
                  <Sun />更新心情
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
                  ><ImagePlus /> {{ preview ? "更换照片" : "拍照或从相册选择"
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
                    <Shuffle />随机抽题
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
                  <Send />送出问题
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
                    <LockKeyhole :size="15" />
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
                  <Mail />封存这封信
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
                  <MailOpen />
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
                  <HeartHandshake />送出和好卡
                </button>
              </template>
              <template
                v-if="event && (panel === '和好回应' || panel === '一个抱抱')"
              >
                <Scene
                  v-if="['hug', 'accept'].includes(event.status)"
                  :moods="[]"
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
                  <Star :fill="fav(target) ? 'currentColor' : 'none'" />{{
                    fav(target) ? "已收藏" : "收藏"
                  }}</button
                ><button class="link" @click="exportCard">
                  <Download />导出纪念卡
                </button>
              </div>
            </template>
          </fieldset>
        </section>
      </div>
    </template>
    <div class="toast" v-if="home.notice" role="status">{{ home.notice }}</div>
  </main>
</template>
