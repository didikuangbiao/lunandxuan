// Opt-in localhost smoke test. Never call the real subscribe or permission prompt.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto("http://localhost:8038/demo/1");
  await page.evaluate(async () => {
    const sw = await navigator.serviceWorker.ready;
    if (!window.isSecureContext || !sw.active || !("PushManager" in window))
      throw Error("Unsupported browser");
    if (await sw.pushManager.getSubscription())
      throw Error("Expected clean browser");
    const { publicKey, subscribed, subscriptionOnly } = await (
      await fetch("/api/push")
    ).json();
    if (subscribed || !subscriptionOnly)
      throw Error("Not an isolated subscription preview");
    const raw = Uint8Array.from(
      atob(publicKey.replaceAll("-", "+").replaceAll("_", "/")),
      (c) => c.charCodeAt(0),
    );
    await crypto.subtle.importKey(
      "raw",
      raw,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const requests = [];
    window.preflight = requests;
    Notification.requestPermission = async () => {
      requests.push("permission");
      return requests.length === 1 ? "denied" : "granted";
    };
    Object.defineProperty(PushManager.prototype, "subscribe", {
      value: async (options) => {
        if (
          !options.userVisibleOnly ||
          !raw.every((v, i) => v === options.applicationServerKey[i])
        )
          throw Error("Public component mismatch");
        requests.push("mock subscribe");
        return {
          toJSON: () => ({ mock: true }),
          unsubscribe: async () => true,
        };
      },
    });
  });
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const toggle = page.getByRole("switch", { name: "手机提醒" });
  await page.getByText("仅测试本机订阅，不发送通知。").waitFor();
  assert(await toggle.isEnabled());
  assert.deepEqual(await page.evaluate(() => window.preflight), []);
  await page.screenshot({ path: "/tmp/day-push-preview.png" });
  const methods = [];
  await page.route("**/api/push", (r) => {
    methods.push(r.request().method());
    return r.fulfill({ body: "null", contentType: "application/json" });
  });
  await toggle.click();
  await page.getByText("未获得通知权限，仍可在站内查看。").waitFor();
  assert.equal(methods.length, 0);
  await toggle.click();
  await page.getByText("已订阅", { exact: true }).waitFor();
  await toggle.click();
  await page.getByText("未订阅", { exact: true }).waitFor();
  assert.deepEqual(methods, ["PUT", "DELETE"]);
  assert.deepEqual(await page.evaluate(() => window.preflight), [
    "permission",
    "permission",
    "mock subscribe",
  ]);
  assert(
    await page.evaluate(
      async () =>
        !(await (
          await navigator.serviceWorker.ready
        ).pushManager.getSubscription()),
    ),
  );
  console.log(
    "Local public key, Service Worker, permission denial and mock subscription toggle passed; no real subscription.",
  );
} finally {
  await browser.close();
}
