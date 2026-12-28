import { onMounted, onUnmounted, ref } from "vue";

export type Sky = {
  phase: "dawn" | "day" | "dusk" | "night";
  weather: "clear" | "cloudy" | "rain" | "snow" | "fog";
  sunX: number; // 0-100 across sky
  sunY: number; // 0-100 height
  label: string;
  temp?: number;
  city?: string;
};

function phaseOf(h: number): Sky["phase"] {
  if (h >= 5 && h < 8) return "dawn";
  if (h >= 8 && h < 17) return "day";
  if (h >= 17 && h < 18.2) return "dusk";
  return "night";
}
function weatherOf(code: number): Sky["weather"] {
  if (code >= 71 && code <= 77) return "snow";
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 99)) return "rain";
  if (code === 45 || code === 48) return "fog";
  if (code >= 1 && code <= 3) return "cloudy";
  return "clear";
}
const labels = {
  dawn: "清晨",
  day: "白天",
  dusk: "傍晚",
  night: "夜晚",
  clear: "晴",
  cloudy: "多云",
  rain: "下雨",
  snow: "下雪",
  fog: "有雾",
};

const CITY_COORDS: Record<string, [number, number]> = {
  深圳: [22.55, 114.07], 广州: [23.13, 113.26], 成都: [30.67, 104.06],
  北京: [39.9, 116.4], 上海: [31.23, 121.47], 惠州: [23.11, 114.42],
  东莞: [23.02, 113.75], 佛山: [23.02, 113.12], 重庆: [29.56, 106.55],
  武汉: [30.59, 114.31], 西安: [34.34, 108.94], 杭州: [30.27, 120.15],
  南京: [32.06, 118.8], 长沙: [28.23, 112.94], 郑州: [34.75, 113.62],
  天津: [39.13, 117.2], 苏州: [31.3, 120.58], 厦门: [24.48, 118.09],
  福州: [26.08, 119.3], 昆明: [25.04, 102.71], 贵阳: [26.65, 106.63],
  南宁: [22.82, 108.37], 海口: [20.04, 110.32], 三亚: [18.25, 109.51],
  哈尔滨: [45.8, 126.53], 沈阳: [41.8, 123.43], 大连: [38.91, 121.61],
  青岛: [36.07, 120.38], 济南: [36.65, 117.12], 合肥: [31.86, 117.28],
  南昌: [28.68, 115.86], 太原: [37.87, 112.55], 石家庄: [38.04, 114.51],
  兰州: [36.06, 103.83], 乌鲁木齐: [43.83, 87.62], 拉萨: [29.65, 91.1],
  香港: [22.32, 114.17], 台北: [25.03, 121.56], 珠海: [22.27, 113.58],
  中山: [22.52, 113.39], 汕头: [23.35, 116.68], 洛阳: [34.62, 112.45],
  漯河: [33.58, 114.02], 绵阳: [31.47, 104.68], 宜宾: [28.75, 104.64],
};
export function cityCoords(name: string) {
  return CITY_COORDS[name.replace(/市$/, "")];
}
const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch {} },
};
let skyTimer = 0;
let skyRefs = 0;
let skyStarted = false;
const sharedSky = ref<Sky>({
  phase: "day",
  weather: "clear",
  sunX: 50,
  sunY: 20,
  label: "",
});
export function useSky() {
  const sky = sharedSky;
  function tick(weather?: Sky["weather"]) {
    const now = new Date();
    const h = now.getHours() + now.getMinutes() / 60;
    const phase = phaseOf(h);
    const dayT = Math.min(1, Math.max(0, (h - 6) / 12)); // 6:00-18:00 arc
    const nightT = h >= 18 ? (h - 18) / 12 : (h + 6) / 12;
    const t = phase === "night" ? nightT : dayT;
    const w = weather ?? sky.value.weather;
    sky.value = {
      phase,
      weather: w,
      sunX: 8 + t * 84,
      sunY: 38 - Math.sin(t * Math.PI) * 30,
      label: labels[phase] + " · " + labels[w],
      temp: sky.value.temp,
      city: sky.value.city,
    };
  }
  async function fetchWeather(lat: number, lon: number) {
    try {
      const r = await fetch(`/api/weather?lat=${lat}&lon=${lon}`, {
        credentials: "include",
      });
      const j = await r.json();
      const temp = j.temp;
      let w = weatherOf(j.code);
      if (temp <= 0) w = "snow";
      tick(w);
      sky.value.temp = temp;
      store.set(
        "sky-weather",
        JSON.stringify({ w: sky.value.weather, at: Date.now() }),
      );
    } catch {
      /* keep time-only sky */
    }
  }
  onMounted(() => {
    skyRefs++;
    tick();
    if (!skyTimer) skyTimer = window.setInterval(() => tick(), 60000);
    if (skyStarted) return;
    skyStarted = true;
    try {
      const cached = JSON.parse(store.get("sky-weather") || "null");
      if (cached && Date.now() - cached.at < 1800000) tick(cached.w);
    } catch {}
    const city = store.get("sky-city");
    if (city) { sky.value.city = city; setCity(city); }
  });
  async function setCity(name: string) {
    const local = cityCoords(name);
    if (local) {
      store.set("sky-city", name);
      sky.value.city = name;
      await fetchWeather(local[0], local[1]);
      return true;
    }
    try {
      const r = await fetch(
        "https://geocoding-api.open-meteo.com/v1/search?count=1&language=zh&name=" +
          encodeURIComponent(name),
      );
      const j = await r.json();
      const hit = j.results?.[0];
      if (!hit) return false;
      store.set("sky-city", name);
      sky.value.city = name;
      await fetchWeather(hit.latitude, hit.longitude);
      return true;
    } catch {
      return false;
    }
  }
  onUnmounted(() => {
    skyRefs = Math.max(0, skyRefs - 1);
    if (skyRefs === 0) { clearInterval(skyTimer); skyTimer = 0; skyStarted = false; }
  });
  return { sky, setCity };
}
