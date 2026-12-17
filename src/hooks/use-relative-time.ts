"use client";

import { useSyncExternalStore } from "react";
import { useFormatter } from "@/i18n/client";
import { relativeParts } from "@/lib/relative-time";

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let now = typeof window === "undefined" ? 0 : Date.now();

function subscribe(cb: () => void) {
  listeners.add(cb);
  if (!timer) {
    now = Date.now(); // React re-reads the snapshot right after subscribing
    timer = setInterval(() => {
      now = Date.now();
      listeners.forEach((l) => l());
    }, 30_000);
  }
  return () => {
    listeners.delete(cb);
    if (!listeners.size && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

/** The current time, ticking every 30 seconds; 0 on the server. */
export function useNow(): number {
  return useSyncExternalStore(
    subscribe,
    () => now,
    () => 0,
  );
}

/** "5 minutes ago", kept fresh every 30 seconds. Empty on the server. */
export function useRelativeTime(): (ms: number) => string {
  const fmt = useFormatter();
  const current = useSyncExternalStore(
    subscribe,
    () => now,
    () => 0,
  );
  return (ms: number) => {
    if (!current) return "";
    const { value, unit } = relativeParts(ms, current);
    return fmt.relative(value, unit);
  };
}
