import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
const base =
  process.env.DOODLE_PORT === "8042"
    ? "http://127.0.0.1:8042"
    : "http://127.0.0.1:8037";
const dest = process.env.DOODLE_SHOTS;
const browser = await chromium.launch();
try {
  const p = await browser.newPage({
    viewport: { width: 970, height: 600 },
    isMobile: false,
    serviceWorkers: "block",
  });
  if (dest) {
    await p.goto("file:///" + dest + "/index.html");
    await p.evaluate(() =>
      Promise.all(Array.from(document.images, (img) => img.decode())),
    );
    await p.screenshot({ path: dest + "/icons.png", fullPage: true });
  }
  const art = new URL("../src/art/doodles/", import.meta.url);
  const names = readdirSync(art).filter((f) => f.endsWith(".svg"));
  const pixels = await p.evaluate(
    async (items) => {
      const c = document.createElement("canvas"),
        n = (c.width = c.height = 272),
        ctx = c.getContext("2d", { willReadFrequently: true });
      return Promise.all(
        items.map(async ([name, url]) => {
          const img = new Image();
          img.src = url;
          await img.decode();
          ctx.clearRect(0, 0, n, n);
          ctx.drawImage(img, 0, 0, n, n);
          const data = ctx.getImageData(0, 0, n, n).data;
          let pad = n;
          for (let i = 3; i < data.length; i += 4)
            if (data[i] > 0) {
              const x = (i >> 2) % n,
                y = Math.floor((i >> 2) / n);
              pad = Math.min(pad, x, y, n - 1 - x, n - 1 - y);
            }
          return [name, pad / 4];
        }),
      );
    },
    names.map((n) => [
      n,
      "data:image/svg+xml;base64," +
        readFileSync(new URL(n, art)).toString("base64"),
    ]),
  );
  console.log(
    "SVG margins",
    pixels.length,
    pixels.sort((a, b) => a[1] - b[1]).slice(0, 4),
  );
  const issues = pixels.filter(([, pad]) => pad < 2 || pad >= 68);
  let skin = "A";
  await p.route("**/api/state*", async (r) => {
    const res = await r.fetch();
    const state = await res.json();
    state.chatTheme = { theme: skin, rev: 1 };
    await r.fulfill({ response: res, json: state });
  });
  for (const id of "ABCDEF") {
    skin = id;
    await p.setViewportSize({ width: 393, height: 852 });
    await p.goto(base + "/demo/1");
    await p.waitForSelector('html[data-skin="' + id + '"] .today .moods');
    await p.evaluate(() =>
      Promise.all(
        [...document.querySelectorAll("img.doodle")].map((x) => x.decode()),
      ),
    );
    await p.waitForTimeout(450);
    if (dest) {
      await p.screenshot({ path: dest + "/" + id + ".png" });
      await p
        .locator(".moods")
        .evaluate((el) =>
          window.scrollBy(0, el.getBoundingClientRect().top - 18),
        );
      await p.screenshot({ path: dest + "/" + id + "-menu.png" });
      await p.evaluate(() =>
        window.scrollTo(0, document.documentElement.scrollHeight),
      );
      await p.screenshot({ path: dest + "/" + id + "-end.png" });
    }
    for (const [width, height] of [
      [393, 852],
      [320, 568],
      [375, 812],
      [430, 932],
      [1280, 860],
    ]) {
      await p.setViewportSize({ width, height });
      const bad = await p.evaluate(async () => {
        window.scrollTo(0, 0);
        await new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        );
        const problems = [];
        const buttons = [
          ...document.querySelectorAll(
            ".moods button,.shortcuts button,.actions button,body>nav button",
          ),
        ];
        if (buttons.length !== 20)
          problems.push("button count " + buttons.length);
        for (const b of buttons) {
          if (!b.closest("nav"))
            b.scrollIntoView({ block: "center", behavior: "instant" });
          const icon = b.querySelector("img.doodle");
          if (!icon?.naturalWidth) {
            problems.push("missing " + b.innerText);
            continue;
          }
          const style = getComputedStyle(icon);
          if (style.filter.includes("invert") || style.objectFit !== "contain")
            problems.push(["filter/fit", b.innerText]);
          if (
            b.closest(".moods,.actions,.shortcuts") &&
            (getComputedStyle(b).backgroundColor !== "rgba(0, 0, 0, 0)" ||
              getComputedStyle(b).boxShadow !== "none")
          )
            problems.push(["opaque button", b.innerText]);
          const r = icon.getBoundingClientRect(),
            a = b.getBoundingClientRect();
          const hit = document.elementFromPoint(
            (r.left + r.right) / 2,
            (r.top + r.bottom) / 2,
          );
          if (!b.contains(hit))
            problems.push(["obstructed", b.innerText, hit?.className]);
          if (
            Math.abs(r.width - r.height) > 1 ||
            r.width < 20 ||
            r.left < 0 ||
            r.right > innerWidth ||
            r.left < a.left - 1 ||
            r.right > a.right + 1 ||
            r.top < a.top - 1 ||
            r.bottom > a.bottom + 1
          )
            problems.push([b.innerText, r.toJSON(), a.toJSON()]);
          if (
            b.scrollWidth > b.clientWidth + 2 ||
            b.scrollHeight > b.clientHeight + 2
          )
            problems.push([
              "overflow",
              b.innerText,
              b.scrollWidth,
              b.clientWidth,
              b.scrollHeight,
              b.clientHeight,
            ]);
        }
        for (const img of document.querySelectorAll(".today img.doodle")) {
          const r = img.getBoundingClientRect();
          if (r.width === 0) continue;
          if (
            r.left < -1 ||
            r.right > innerWidth + 1 ||
            Math.abs(r.width - r.height) > 1
          )
            problems.push(["bounds", img.className, r.toJSON()]);
        }
        if (document.body.scrollWidth > innerWidth + 1)
          problems.push("page overflow");
        return problems;
      });
      if (bad.length) issues.push([id, width, bad]);
    }
  }
  console.log("issues", JSON.stringify(issues).slice(0, 1300));
  assert.equal(issues.length, 0);
  console.log("All six skins at five widths passed");
} finally {
  await browser.close();
}
