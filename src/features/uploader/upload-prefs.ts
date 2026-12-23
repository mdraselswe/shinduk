"use client";

import { useSyncExternalStore } from "react";

/**
 * How uploads behave on this device (not synced: Wi-Fi only makes sense for
 * the phone, not the PC). Kept in localStorage.
 */
export interface UploadPrefs {
  /** Wait for Wi-Fi instead of using mobile data (where the browser says which it is). */
  wifiOnly: boolean;
  /** Wait for a charger. */
  chargingOnly: boolean;
  /** Pause while the battery is below 15% and not charging. */
  batterySaver: boolean;
  /** Show a notification when a backup finishes while Shinduk is in the background. */
  notify: boolean;
}

const KEY = "shinduk.uploadPrefs";
const DEFAULTS: UploadPrefs = { wifiOnly: false, chargingOnly: false, batterySaver: true, notify: false };
const listeners = new Set<() => void>();
let cache: { raw: string | null; prefs: UploadPrefs } | null = null;

export function uploadPrefs(): UploadPrefs {
  if (typeof localStorage === "undefined") return DEFAULTS;
  const raw = localStorage.getItem(KEY);
  if (cache?.raw === raw) return cache.prefs;
  let prefs = DEFAULTS;
  try {
    prefs = raw ? { ...DEFAULTS, ...(JSON.parse(raw) as Partial<UploadPrefs>) } : DEFAULTS;
  } catch {
    prefs = DEFAULTS;
  }
  cache = { raw, prefs };
  return prefs;
}

export function setUploadPrefs(patch: Partial<UploadPrefs>): void {
  localStorage.setItem(KEY, JSON.stringify({ ...uploadPrefs(), ...patch }));
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) fn();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

/** Calls `fn` when a setting changes, in this tab or another. Returns how to stop. */
export const onUploadPrefsChange = (fn: () => void): (() => void) => subscribe(fn);

const PAUSED_KEY = "shinduk.uploadsPaused";

/** Did the person pause the backup on this device? Kept, so a reload or another tab doesn't start it again. */
export function uploadsPaused(): boolean {
  try {
    return localStorage.getItem(PAUSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function setUploadsPaused(on: boolean): void {
  try {
    if (on) localStorage.setItem(PAUSED_KEY, "1");
    else localStorage.removeItem(PAUSED_KEY);
  } catch {
    // No storage here: the pause lasts as long as the page.
  }
}

/** Calls `fn` when another tab pauses or resumes. Returns how to stop. */
export function onPausedElsewhere(fn: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === PAUSED_KEY) fn();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

export function useUploadPrefs(): UploadPrefs {
  return useSyncExternalStore(subscribe, uploadPrefs, () => DEFAULTS);
}

interface NetworkInfo {
  type?: string;
  addEventListener?: (type: "change", fn: () => void) => void;
}

/** "cellular", "wifi", "ethernet"… or null where the browser doesn't say (iPhone, desktop Safari, Firefox). */
export function connectionType(): string | null {
  if (typeof navigator === "undefined") return null;
  return (navigator as Navigator & { connection?: NetworkInfo }).connection?.type ?? null;
}

export function onConnectionChange(fn: () => void): void {
  (navigator as Navigator & { connection?: NetworkInfo }).connection?.addEventListener?.("change", fn);
}

export interface BatteryInfo {
  level: number;
  charging: boolean;
  addEventListener: (type: "levelchange" | "chargingchange", fn: () => void) => void;
}

/** The battery, where the browser shares it (Chrome on Android and PCs). */
export async function battery(): Promise<BatteryInfo | null> {
  const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryInfo> };
  try {
    return (await nav.getBattery?.()) ?? null;
  } catch {
    return null;
  }
}

export type HoldReason = "wifi" | "charger" | "battery";

/** Why uploads should wait right now, if they should. Pure, for tests. */
export function holdReason(
  prefs: Pick<UploadPrefs, "wifiOnly" | "chargingOnly" | "batterySaver">,
  network: string | null,
  power: Pick<BatteryInfo, "level" | "charging"> | null,
): HoldReason | null {
  if (prefs.wifiOnly && network === "cellular") return "wifi";
  if (prefs.chargingOnly && power && !power.charging) return "charger";
  if (prefs.batterySaver && power && !power.charging && power.level < 0.15) return "battery";
  return null;
}
