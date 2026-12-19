import { app } from "electron";
import fs from "node:fs";
import path from "node:path";

/** Starting with the computer, hidden in the tray. Windows and macOS have a setting for it; Linux reads a file. */
const HIDDEN = ["--hidden"];
const linuxFile = () => path.join(app.getPath("appData"), "autostart", "shinduk.desktop");

export function autostartOn() {
  if (process.platform === "linux") return fs.existsSync(linuxFile());
  const { openAtLogin } = app.getLoginItemSettings({ args: HIDDEN });
  return openAtLogin;
}

export function setAutostart(on) {
  if (process.platform !== "linux") {
    app.setLoginItemSettings({ openAtLogin: on, args: HIDDEN });
    return;
  }
  const file = linuxFile();
  if (!on) {
    fs.rmSync(file, { force: true });
    return;
  }
  // An AppImage runs from a temporary folder; APPIMAGE is the file the person keeps.
  const program = process.env.APPIMAGE ?? process.execPath;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    `[Desktop Entry]\nType=Application\nName=Shinduk\nExec="${program.replace(/(["`$\\])/g, "\\$1")}" --hidden\nX-GNOME-Autostart-enabled=true\n`,
  );
}

export function startedHidden() {
  return process.argv.includes("--hidden") || app.getLoginItemSettings().wasOpenedAtLogin === true;
}
