/**
 * An installed app on a clean machine (GitHub's, .github/workflows/apps.yml):
 * does it open the site, see itself as the app, and start with the computer?
 *
 *   node e2e/installed.mjs <program> [arguments…]
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = 9333;
const [program, ...args] = process.argv.slice(2);
const app = spawn(program, [`--remote-debugging-port=${PORT}`, ...args], { stdio: "inherit" });
let ended = null;
app.on("exit", (code) => (ended = code));

async function until(test, what, seconds = 90) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    if (ended !== null) throw new Error(`The app ended with ${ended} before ${what}`);
    const found = await test().catch(() => null);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Waited ${seconds} s for ${what}`);
}

/** One expression in the app's page, over Chromium's debugging port. No answer in 10 seconds: the caller asks again. */
function evaluate(address, expression) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(address);
    const late = setTimeout(() => {
      reject(new Error("no answer"));
      socket.close();
    }, 10_000);
    socket.onclose = () => {
      clearTimeout(late);
      reject(new Error("closed"));
    };
    socket.onerror = () => reject(new Error("no connection"));
    socket.onopen = () =>
      socket.send(
        JSON.stringify({
          id: 1,
          method: "Runtime.evaluate",
          params: { expression, awaitPromise: true, returnByValue: true },
        }),
      );
    socket.onmessage = ({ data }) => {
      const answer = JSON.parse(data);
      if (answer.id !== 1) return;
      // The page was replaced while it loaded: the caller asks again.
      if (answer.error) reject(new Error(answer.error.message));
      else resolve(answer.result.result.value);
      socket.close();
    };
  });
}

function startsWithComputer() {
  if (process.platform === "win32")
    return execFileSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run"]).includes(
      "--hidden",
    );
  if (process.platform === "linux")
    return fs.existsSync(path.join(os.homedir(), ".config/autostart/shinduk.desktop"));
  return true; // macOS keeps this where a script can't look.
}

try {
  const page = await until(async () => {
    const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
    return tabs.find((tab) => tab.url.startsWith("https://shinduk.shojashapta.com/app/"));
  }, "the site to open");
  const platform = await until(
    () => evaluate(page.webSocketDebuggerUrl, "window.shindukDesktop?.platform"),
    "the page to see the app",
  );
  assert.equal(platform, process.platform);
  console.log(
    "Starts with the computer, says the app:",
    await evaluate(page.webSocketDebuggerUrl, "window.shindukDesktop.getAutostart()"),
  );
  await until(async () => startsWithComputer(), "starting with the computer to be set", 20);
  // Playing videos and opening offline need the site's service worker.
  await until(
    () =>
      evaluate(page.webSocketDebuggerUrl, "navigator.serviceWorker.ready.then((r) => r.active.scriptURL)"),
    "the service worker",
  ).catch(async (error) => {
    const why = `navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(
      (r) => [r.installing, r.waiting, r.active].map((w) => w?.state ?? "-").join(" "), String)`;
    console.log("Service worker:", await evaluate(page.webSocketDebuggerUrl, why).catch(String));
    const missing = `(async () => {
      const list = JSON.parse((await (await fetch("/sw.js")).text()).match(/const PRECACHE = (.*);/)[1]);
      const [name] = (await caches.keys()).filter((k) => k.startsWith("site-"));
      const has = new Set((await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname));
      const left = list.map(([url]) => url).filter((url) => !has.has(decodeURI(url)) && !has.has(url));
      return left.length + " of " + list.length + " files missing: " + left.slice(0, 12).join(" ");
    })()`;
    console.log("Offline copy:", await evaluate(page.webSocketDebuggerUrl, missing).catch(String));
    throw error;
  });
  console.log("ok: opens the site, knows it is the app, starts with the computer, has its service worker");
} finally {
  app.kill();
}
