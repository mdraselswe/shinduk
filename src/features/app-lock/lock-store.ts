"use client";

import { useSyncExternalStore } from "react";
import { getMeta, META, setMeta } from "@/features/library";
import { askFinger, hideInRecents, watchShown, type FingerWords } from "@/infrastructure/native";
import { isPin, makeLock, waitAfter, type LockAfter, type LockRecord } from "./lock";

/**
 * Is Shinduk locked? One store for the page. Work in the background (uploads,
 * folders) doesn't look at it: a backup goes on while the screen is locked.
 */

export interface LockState {
  /** "unknown" until the library says whether there is a lock. */
  status: "unknown" | "off" | "open" | "locked";
  /** Opened once since the page started: the screens behind the lock may stay. */
  seen: boolean;
  finger: boolean;
  length: number;
  after: LockAfter;
  /** Too many wrong tries: the next one not before this time. */
  until: number;
}

const START: LockState = { status: "unknown", seen: false, finger: false, length: 0, after: "1", until: 0 };
/** In a window that stays open: locked after this long without a touch or key, at the earliest. */
const IDLE_AT_LEAST = 5 * 60_000;

let state = START;
const listeners = new Set<() => void>();

function set(next: Partial<LockState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useAppLock(): LockState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => START,
  );
}

const read = () => getMeta<LockRecord | null>(META.appLock);

const facts = (lock: LockRecord) => ({
  finger: lock.finger !== undefined,
  length: lock.length,
  after: lock.after,
  until: lock.until ?? 0,
});

async function save(lock: LockRecord | null) {
  await setMeta(META.appLock, lock);
  hideInRecents(lock !== null);
}

const playing = () =>
  [...document.querySelectorAll<HTMLMediaElement>("video, audio")].filter((m) => !m.paused);

export function lockNow(): void {
  if (state.status !== "open") return;
  for (const media of playing()) media.pause();
  set({ status: "locked" });
}

/** Reads the lock once the library is open, and locks again when nobody uses Shinduk. */
export function startAppLock(): () => void {
  let stopped = false;
  void read()
    .catch(() => undefined)
    .then((lock) => {
      if (stopped) return;
      hideInRecents(Boolean(lock));
      if (lock) set({ status: "locked", ...facts(lock) });
      else set({ status: "off", seen: true });
    });

  let used = Date.now();
  const touch = () => {
    used = Date.now();
  };
  const away = () => Date.now() - used;
  const limit = () => Number(state.after) * 60_000;
  let shown = document.visibilityState === "visible";
  const stopWatching = watchShown((next) => {
    shown = next;
    if (shown && away() >= limit()) return lockNow();
    touch();
    if (!shown && limit() === 0) lockNow();
  });
  const timer = setInterval(() => {
    if (state.status !== "open") return;
    if (shown && playing().length > 0) return touch();
    const wait = shown ? Math.max(limit(), IDLE_AT_LEAST) : limit();
    if (away() >= wait) lockNow();
  }, 10_000);
  const inputs = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
  for (const name of inputs) window.addEventListener(name, touch, { passive: true, capture: true });
  return () => {
    stopped = true;
    clearInterval(timer);
    for (const name of inputs) window.removeEventListener(name, touch, { capture: true });
    stopWatching();
    set(START);
  };
}

export type PinAnswer = "ok" | "wrong" | "wait";

/** Is this the PIN? Wrong tries are counted on the device, so a reload doesn't give new ones. */
export async function checkPin(pin: string): Promise<PinAnswer> {
  const lock = await read();
  if (!lock) return "ok";
  if ((lock.until ?? 0) > Date.now()) {
    set({ until: lock.until ?? 0 });
    return "wait";
  }
  if (await isPin(lock, pin)) {
    if (lock.failed) await setMeta(META.appLock, { ...lock, failed: 0, until: 0 });
    set({ until: 0 });
    return "ok";
  }
  const failed = (lock.failed ?? 0) + 1;
  const wait = waitAfter(failed);
  const until = wait > 0 ? Date.now() + wait : 0;
  await setMeta(META.appLock, { ...lock, failed, until });
  set({ until });
  return wait > 0 ? "wait" : "wrong";
}

const open = () => set({ status: "open", seen: true });

export async function unlockWithPin(pin: string): Promise<PinAnswer> {
  const answer = await checkPin(pin);
  if (answer === "ok") open();
  return answer;
}

export async function unlockWithFinger(words: FingerWords): Promise<boolean> {
  const lock = await read();
  if (!lock?.finger || !(await askFinger(lock.finger, words))) return false;
  if (lock.failed) await setMeta(META.appLock, { ...lock, failed: 0, until: 0 });
  open();
  return true;
}

/** Turns the lock on, or gives it a new PIN. */
export async function setPin(pin: string): Promise<void> {
  const old = await read();
  const lock = await makeLock(pin, old ?? undefined);
  await save(lock);
  set({ status: "open", seen: true, ...facts(lock) });
}

export async function changeLock(change: { after?: LockAfter; finger?: string | null }): Promise<void> {
  const lock = await read();
  if (!lock) return;
  const next: LockRecord = { ...lock, ...(change.after ? { after: change.after } : {}) };
  if (change.finger === null) delete next.finger;
  else if (change.finger) next.finger = change.finger;
  await save(next);
  set(facts(next));
}

export async function turnLockOff(): Promise<void> {
  await save(null);
  set({ status: "off", seen: true });
}
