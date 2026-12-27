import { chromium } from "playwright";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const browser = await chromium.launch({ channel: "chrome" });
const errors = [];
const url = "http://localhost:8037";
const secret = randomUUID();
const number = "13" + "0".repeat(9);
const click = (p, name) => p.getByRole("button", { name, exact: true }).click();
async function open(path = "") {
  const p = await browser.newPage({
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
  });
  p.setDefaultTimeout(10000);
  p.on("pageerror", (e) => errors.push(e.name));
  await p.goto(url + path);
  return p;
}
try {
  const p = await open("/trial/1");
  await click(p, "打开我们的小家");
  await click(p, "设置");
  await p.getByText("账号与安全", { exact: false }).first().click();
  await click(p, "绑定手机号");
  await p.getByPlaceholder("11 位手机号").fill(number);
  await p.getByPlaceholder("设置新密码").fill(secret);
  await p.getByPlaceholder("再次输入新密码").fill(secret);
  await click(p, "确认");
  await click(p, "我已妥善保存");
  const tab = await open();
  await tab.getByPlaceholder("手机号").fill(number);
  await tab.getByPlaceholder("登录密码").fill(secret);
  await click(tab, "打开我们的小家");
  await tab.locator("nav").waitFor();
  await click(p, "刷新");
  await click(p, "退出其他设备");
  await p.getByPlaceholder("你的当前密码").fill(secret);
  await click(p, "确认");
  await p.getByText("当前设备").waitFor();
  await tab.reload();
  await click(tab, "扫码登录");
  const src = await tab.locator("img.qr").getAttribute("src");
  await p.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = image.width;
    canvas.getContext("2d").drawImage(image, 0, 0);
    navigator.mediaDevices.getUserMedia = async () => {
      const stream = canvas.captureStream(8);
      const interval = setInterval(() => {
        if (!stream.active) clearInterval(interval);
        else canvas.getContext("2d").drawImage(image, 0, 0);
      }, 125);
      return stream;
    };
  }, src);
  await p.bringToFront();
  await click(p, "扫码登录");
  await click(p, "确认");
  await tab.bringToFront();
  await tab.locator("nav").waitFor();
  await p.bringToFront();
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await click(p, "添加通行密钥");
  await p.getByPlaceholder("你的当前密码").fill(secret);
  await click(p, "确认");
  await p.getByRole("button", { name: "移除", exact: true }).waitFor();
  await p.context().clearCookies();
  await p.reload();
  await click(p, "使用通行密钥登录");
  await p.locator("nav").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Binding, password, revoke, camera QR and virtual WebAuthn passed",
  );
} finally {
  await browser.close();
}
