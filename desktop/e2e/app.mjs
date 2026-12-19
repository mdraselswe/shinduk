/**
 * The desktop app for real: a folder is chosen, the window closed, the app quit
 * and started again, and new files must land in the upload queue each time with
 * nobody touching anything. Telegram is never reached.
 *
 * Needs the built site (`pnpm build`): pnpm -C desktop e2e
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDemoLibrary } from "../../tests/e2e/support/demo-library.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(root, "package.json"));
const { _electron } = require("@playwright/test");
const electron = createRequire(path.join(root, "desktop/package.json"))("electron");

const PORT = 3217;
const work = path.join(root, "test-results/desktop");
const folder = path.join(work, "Photos to keep");
const profile = path.join(work, "profile");
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(path.join(folder, "2024"), { recursive: true });

/** Old enough not to count as "still being written". */
function put(name) {
  const file = path.join(folder, name);
  fs.writeFileSync(file, `contents of ${name}`);
  const past = new Date(Date.now() - 60_000);
  fs.utimesSync(file, past, past);
}

async function until(test, what, seconds = 40) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const found = await test();
    if (found) return found;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Waited ${seconds} s for ${what}`);
}

/** Telegram and the relay stay out of reach, so the app works with what it has. */
const OFFLINE = "--host-resolver-rules=MAP * 127.0.0.1:9, EXCLUDE localhost";

const start = async (...args) => {
  const app = await _electron.launch({
    executablePath: electron,
    args: [path.join(root, "desktop"), `--user-data-dir=${profile}`, OFFLINE, ...args],
    env: { ...process.env, SHINDUK_URL: `http://localhost:${PORT}` },
  });
  return { app, page: await app.firstWindow() };
};

/** Paths waiting in the upload queue, read straight from the page's database. */
const queued = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open("shinduk-library-1001");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const all = open.result.transaction("queue").objectStore("queue").getAll();
          all.onsuccess = () => {
            open.result.close();
            resolve(all.result.map((q) => q.path));
          };
        };
      }),
  );
const hasQueued = (page, name) =>
  until(async () => (await queued(page)).includes(name), `${name} in the queue`);
const isVisible = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible());
const step = (text) => console.log("ok", text);

const serve = path.join(path.dirname(require.resolve("serve/package.json")), "build/main.js");
const server = spawn(process.execPath, [serve, "out", "-l", String(PORT), "--no-clipboard"], {
  cwd: root,
  stdio: "ignore",
});
let running;
try {
  await until(
    () =>
      fetch(`http://localhost:${PORT}`).then(
        (r) => r.ok,
        () => false,
      ),
    "the site",
  );
  put("2024/first.jpg");

  running = await start();
  let { app, page } = running;
  const goto = page.goto.bind(page);
  page.goto = (url, options) => goto(new URL(url, `http://localhost:${PORT}`).href, options);
  await openDemoLibrary(page, { empty: true });
  await page.goto("/app/upload/");
  await page.getByRole("switch", { name: "Start with this computer" }).waitFor();
  assert.equal(await page.getByText("Get Shinduk for this computer").count(), 0);
  step("the page knows it runs in the app");

  const cdp = await page.context().newCDPSession(page);
  const data = { items: [], files: [folder], dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"])
    await cdp.send("Input.dispatchDragEvent", { type, x: 500, y: 400, data });
  await hasQueued(page, "2024/first.jpg");
  step("a chosen folder is looked through");

  put("while-open.jpg");
  await hasQueued(page, "while-open.jpg");
  step("a new file is seen while the window is open");

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  assert.equal(await isVisible(app), false);
  put("while-hidden.jpg");
  await hasQueued(page, "while-hidden.jpg");
  step("a new file is seen with the window closed");

  const write = await page.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const open = indexedDB.open("shinduk-library-1001");
      open.onsuccess = () => resolve(open.result);
    });
    const rows = await new Promise((resolve) => {
      const all = db.transaction("handles").objectStore("handles").getAll();
      all.onsuccess = () => resolve(all.result);
    });
    db.close();
    const { handle } = rows[0];
    return [
      await handle.queryPermission({ mode: "read" }),
      await handle.queryPermission({ mode: "readwrite" }),
    ];
  });
  assert.deepEqual(write, ["granted", "denied"]);
  step("the folder can be read, not changed");

  await app.evaluate(({ app: electronApp }) => electronApp.quit());
  await app.waitForEvent("close").catch(() => undefined);
  put("while-off.jpg");
  running = await start("--hidden");
  ({ app, page } = running);
  await page.waitForURL(/\/app\//);
  await hasQueued(page, "while-off.jpg");
  assert.equal(await isVisible(app), false);
  step("after a restart, hidden, a file from meanwhile is seen");
  const all = await queued(page);
  assert.equal(new Set(all).size, all.length, `queued twice: ${all.join(", ")}`);
  step("every file is in the queue once");
} finally {
  await running?.app.evaluate(({ app }) => app.exit(0)).catch(() => undefined);
  server.kill();
}
