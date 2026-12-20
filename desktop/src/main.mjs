import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  powerSaveBlocker,
} from "electron";
import { Notification, session, shell, Tray } from "electron";
import updater from "electron-updater";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { autostartOn, setAutostart, startedHidden } from "./autostart.mjs";
import {
  cleanStatus,
  isOurs,
  mayBackUp,
  opensOutside,
  shouldRefresh,
  SITE,
  standingPermission,
} from "./policy.mjs";
import { text } from "./strings.mjs";

/**
 * Shinduk for the desktop (docs/adr/0012): the web app in a window that keeps
 * working in the tray. It adds three things a browser tab can't have: starting
 * with the computer, staying on when the window closes, and folder access that
 * lasts. Uploading itself is the web app's.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
/** Tests and development may point at a local build; an installed app never does. */
const site = (!app.isPackaged && process.env.SHINDUK_URL) || SITE;
const RELEASES = "https://github.com/mdraselswe/shinduk/releases/latest";
const RETRY_MS = 15_000;
const HOUR = 60 * 60_000;
/** How long files may be changed after a yes. A big folder takes hours to come back; the page ends it sooner. */
const CHANGE_FOR_MS = { delete: 10 * 60_000, restore: 12 * HOUR };

let win = null;
let tray = null;
let quitting = false;
let status = cleanStatus(null);
let loadedAt = 0;
/** The page didn't open (no internet yet): the waiting page is shown meanwhile. */
let waiting = false;
let update = null;
let awake = null;
/** The folders files may be deleted from ("Free up space") and put back into for now, after a yes in our own window. */
const changing = { delete: null, restore: null };

const t = (key, values) => text(status.lang, key, values);

// ── small settings file ─────────────────────────────────────────────────────

const settingsFile = () => path.join(app.getPath("userData"), "shell.json");
function settings() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
  } catch {
    return {};
  }
}
function remember(patch) {
  fs.writeFileSync(settingsFile(), JSON.stringify({ ...settings(), ...patch }));
}

// ── window ───────────────────────────────────────────────────────────────────

function show() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  app.dock?.show();
  win.show();
  win.focus();
}

function load() {
  if (!win) return;
  win.loadURL(`${site}/app/`).catch(() => undefined);
}

function createWindow(visible) {
  win = new BrowserWindow({
    width: 1180,
    height: 800,
    minWidth: 360,
    minHeight: 560,
    show: false,
    title: "Shinduk",
    icon: path.join(here, "../assets/icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Hidden in the tray it must work at full speed.
      backgroundThrottling: false,
    },
  });
  if (visible) win.once("ready-to-show", show);
  else app.dock?.hide();

  win.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
    app.dock?.hide();
    if (!settings().toldAboutTray && Notification.isSupported()) {
      remember({ toldAboutTray: true });
      new Notification({ title: t("stillOn"), body: t("stillOnBody") }).show();
    }
  });

  const page = win.webContents;
  page.on("did-finish-load", () => {
    if (isOurs(page.getURL(), site)) {
      waiting = false;
      loadedAt = Date.now();
    }
  });
  page.on("did-fail-load", (_event, code, _text, url, isMainFrame) => {
    // -3: a load replaced by another one.
    if (!isMainFrame || code === -3 || !isOurs(url, site)) return;
    waiting = true;
    status = { ...status, uploading: false, text: t("offline") };
    refreshTray();
    void win.loadFile(path.join(here, "offline.html"));
  });
  page.on("render-process-gone", () => setTimeout(load, 5000));
  // A page that asks "leave?" because files are uploading must not stop Quit.
  page.on("will-prevent-unload", (event) => event.preventDefault());

  page.on("will-navigate", (event, url) => {
    if (isOurs(url, site)) return;
    event.preventDefault();
    if (opensOutside(url)) void shell.openExternal(url);
  });
  page.setWindowOpenHandler(({ url }) => {
    if (opensOutside(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  load();
}

// ── what the page may do ─────────────────────────────────────────────────────

/** Files saved from the page in this run: they were empty when the save window made them. */
const saved = new Set();
function isFresh(file) {
  if (saved.has(file)) return true;
  try {
    const found = fs.statSync(file);
    if (!found.isFile() || found.size > 0) return false;
  } catch {
    return false;
  }
  saved.add(file);
  return true;
}

function guard() {
  const { defaultSession } = session;
  const may = (permission, details) =>
    standingPermission(permission, details, Object.values(changing).filter(Boolean), isFresh);
  defaultSession.setPermissionCheckHandler(
    (_contents, permission, origin, details) => isOurs(origin, site) && may(permission, details),
  );
  defaultSession.setPermissionRequestHandler((contents, permission, answer, details) =>
    answer(isOurs(contents.getURL(), site) && may(permission, details)),
  );
  defaultSession.on("file-system-access-restricted", (_event, details, answer) => {
    const own = ["desktop", "documents", "downloads", "pictures", "music", "videos"].map((name) => {
      try {
        return app.getPath(name);
      } catch {
        return "";
      }
    });
    if (isOurs(details.origin, site) && mayBackUp(details.path, { own, systemRoot: app.getPath("home") }))
      return answer("allow");
    void dialog
      .showMessageBox(win, { type: "info", message: t("noFolder"), detail: t("noFolderBody") })
      .then(() => answer("deny"));
  });
}

const fromUs = (event) => isOurs(event.senderFrame?.url ?? "", site);

function listen() {
  ipcMain.handle("autostart:get", (event) => fromUs(event) && autostartOn());
  ipcMain.handle("autostart:set", (event, on) => {
    if (!fromUs(event)) return false;
    setAutostart(on === true);
    refreshTray();
    return autostartOn();
  });
  const askToChange = async (event, folder, what) => {
    if (!fromUs(event) || typeof folder !== "string" || !folder) return false;
    const restoring = what === "restore";
    const { response } = await dialog.showMessageBox(win, {
      type: restoring ? "question" : "warning",
      message: t(restoring ? "restore" : "write", { folder }),
      detail: t(restoring ? "restoreBody" : "writeBody"),
      buttons: [t("cancel"), t("allow")],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (response !== 1) return false;
    changing[what] = { folder, until: Date.now() + CHANGE_FOR_MS[what] };
    return true;
  };
  ipcMain.handle("delete:allow", (event, folder) => askToChange(event, folder, "delete"));
  ipcMain.handle("restore:allow", (event, folder) => askToChange(event, folder, "restore"));
  ipcMain.handle("restore:end", (event) => {
    if (fromUs(event)) changing.restore = null;
  });
  ipcMain.on("status", (event, value) => {
    if (!fromUs(event)) return;
    status = cleanStatus(value);
    keepAwake();
    refreshTray();
  });
}

/** While files are going up, a plugged-in computer doesn't fall asleep by itself; the screen still may. */
function keepAwake() {
  const want = status.uploading && !powerMonitor.isOnBatteryPower();
  if (want && awake === null) awake = powerSaveBlocker.start("prevent-app-suspension");
  else if (!want && awake !== null) {
    powerSaveBlocker.stop(awake);
    awake = null;
  }
}

// ── tray ─────────────────────────────────────────────────────────────────────

function refreshTray() {
  if (!tray) return;
  tray.setToolTip(status.text ? `Shinduk: ${status.text}` : "Shinduk");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      ...(status.text ? [{ label: status.text, enabled: false }, { type: "separator" }] : []),
      { label: t("open"), click: show },
      {
        label: t("autostart"),
        type: "checkbox",
        checked: autostartOn(),
        click: (item) => {
          setAutostart(item.checked);
          refreshTray();
        },
      },
      ...(update
        ? [
            {
              label: t(update.ready ? "update" : "getUpdate", { version: update.version }),
              click: takeUpdate,
            },
          ]
        : []),
      { type: "separator" },
      {
        label: t("quit"),
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
}

function createTray() {
  const mac = process.platform === "darwin";
  const image = nativeImage.createFromPath(
    path.join(here, "../assets", mac ? "trayTemplate.png" : "tray.png"),
  );
  if (mac) image.setTemplateImage(true);
  tray = new Tray(image);
  if (!mac) tray.on("click", show);
  refreshTray();
}

// ── new versions ─────────────────────────────────────────────────────────────

/** macOS installs updates only for signed apps, which this isn't: there the menu opens the download page. */
const canInstallUpdates = process.platform !== "darwin";

function takeUpdate() {
  if (!update?.ready) return void shell.openExternal(RELEASES);
  quitting = true;
  updater.autoUpdater.quitAndInstall(true, true);
}

function watchUpdates() {
  if (!app.isPackaged) return;
  const { autoUpdater } = updater;
  autoUpdater.autoDownload = canInstallUpdates;
  autoUpdater.autoInstallOnAppQuit = canInstallUpdates;
  autoUpdater.on("update-available", ({ version }) => {
    if (canInstallUpdates) return;
    update = { version, ready: false };
    refreshTray();
  });
  autoUpdater.on("update-downloaded", ({ version }) => {
    update = { version, ready: true };
    refreshTray();
  });
  autoUpdater.on("error", (error) => console.warn("Update check:", error.message));
  const check = () => void autoUpdater.checkForUpdates().catch(() => undefined);
  setTimeout(check, 60_000);
  setInterval(check, 6 * HOUR);
}

// ── start ────────────────────────────────────────────────────────────────────

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.setAppUserModelId("com.shojashapta.shinduk");
  app.on("second-instance", show);
  app.on("activate", show);
  app.on("before-quit", () => (quitting = true));
  app.on("window-all-closed", () => undefined);

  void app.whenReady().then(() => {
    Menu.setApplicationMenu(
      process.platform === "darwin"
        ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }])
        : null,
    );
    // On from the first start: a backup that has to be opened by hand is soon forgotten.
    if (app.isPackaged && !settings().autostartChosen) {
      setAutostart(true);
      remember({ autostartChosen: true });
    }
    guard();
    listen();
    createWindow(!startedHidden());
    createTray();
    watchUpdates();

    powerMonitor.on("on-battery", keepAwake);
    powerMonitor.on("on-ac", keepAwake);
    setInterval(() => {
      if (waiting) load();
    }, RETRY_MS);
    setInterval(() => {
      const visible = win?.isVisible() ?? false;
      if (shouldRefresh({ loadedAt, now: Date.now(), visible, busy: status.uploading })) load();
    }, HOUR);
  });
}
