import { site } from "@/config";
import { downloadUrl, type DeviceOs } from "@/features/uploader";
import type { MessageKey } from "@/i18n";

/** What is new in the newest app, for people who still have an older one. Change it with each release (docs/apps.md). */
export const NEWS: Record<"android" | "desktop", readonly MessageKey[]> = {
  android: ["update.newsScan", "update.newsShare"],
  desktop: [],
};

/** What to do with the downloaded file, one line for each step. */
export const STEPS: Record<DeviceOs, readonly MessageKey[]> = {
  android: ["update.androidOpen", "update.androidAllow", "update.androidInstall"],
  windows: ["update.windowsOpen", "update.windowsUnknown"],
  mac: ["update.macQuit", "update.macReplace", "update.macAllow"],
  linux: ["update.linuxPick", "update.linuxReplace"],
};

/** The desktop app's version, from the browser name Electron gives it: `… Shinduk/0.5.0 Chrome/… Electron/…`. */
export const desktopVersion = (userAgent: string): string | null =>
  /\bshinduk[\w-]*\/(\d+\.\d+\.\d+)/i.exec(userAgent)?.[1] ?? null;

/** Is `a` an older version than `b`? Both like `1.2.3`. */
export function isOlder(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i += 1) {
    const diff = (x?.[i] ?? 0) - (y?.[i] ?? 0);
    if (diff !== 0) return diff < 0;
  }
  return false;
}

/**
 * Where this device gets the newest version: straight to its own file. The
 * page can't tell which of the two Linux files is installed, so there the
 * release itself opens.
 */
export const updateUrl = (os: DeviceOs): string =>
  os === "linux" ? site.apps.downloads.replace(/\/download\/?$/, "") : downloadUrl(os);

export interface Snooze {
  /** The version the person was told about. */
  version: string;
  until: number;
}

/** "Later" counts for one version: a newer one is told at once. */
export const isSnoozed = (snooze: Snooze | null, version: string, now: number): boolean =>
  snooze?.version === version && now < snooze.until;
