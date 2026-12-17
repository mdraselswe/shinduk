import { useSyncExternalStore } from "react";

/**
 * The relay's ADMIN_TOKEN, kept only on the owner's device (localStorage) so
 * Settings can make invite codes. Signing out forgets it.
 */

const KEY = "shinduk.ownerKey";
const listeners = new Set<() => void>();
const notify = () => {
  for (const fn of listeners) fn();
};

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function setOwnerKey(value: string): void {
  localStorage.setItem(KEY, value.trim());
  notify();
}

export function clearOwnerKey(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: nothing was saved.
  }
  notify();
}

export function useOwnerKey(): string | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      const onStorage = (e: StorageEvent) => {
        if (e.key === KEY) fn();
      };
      window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(fn);
        window.removeEventListener("storage", onStorage);
      };
    },
    read,
    () => null,
  );
}
