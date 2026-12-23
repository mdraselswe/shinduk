"use client";

import Dexie, { liveQuery } from "dexie";
import { useEffect, useEffectEvent, useState } from "react";
import { usePageVisible } from "@/hooks/use-page-visible";

export interface LiveOptions {
  /**
   * Remember the last result while the app is open: a screen you come back to
   * shows it at once (no skeleton, no jump) and then refreshes. Never for
   * anything decrypted from the vault.
   */
  keep?: boolean;
  /**
   * For heavy queries (whole-table counts and sums): instead of re-running on
   * every write, re-run at most once per `throttleMs` after a write to one of
   * these tables, in this tab or another. Keeps the UI smooth while hundreds
   * of uploads update the queue. A query that gets slow in a big library waits
   * longer (restAfter), so it never keeps the device busy all the time.
   */
  tables?: readonly string[];
  throttleMs?: number;
  /**
   * Keep reading while the page is hidden (a background tab, the desktop app
   * in the tray). Only for what works unseen, like the tray's status. Other
   * queries pause there, keep their last result, and read once on return.
   */
  whileHidden?: boolean;
}

/** Last results by key. A reload (also sign-out and another account) empties it. */
const kept = new Map<string, unknown>();
const KEPT_MAX = 16;

function remember(key: string, data: unknown) {
  kept.delete(key);
  kept.set(key, data);
  const oldest = kept.keys().next();
  if (kept.size > KEPT_MAX && !oldest.done) kept.delete(oldest.value);
}

/**
 * Re-runs an IndexedDB query whenever the tables it read change (Dexie
 * liveQuery), in this tab or another. `key` names the query's inputs: change
 * it to run a different query.
 */
export function useLive<T>(
  key: string,
  query: () => Promise<T>,
  initial: T,
  options?: LiveOptions,
): { data: T; loading: boolean } {
  const keep = options?.keep ?? false;
  const [state, setState] = useState<{ key: string; data: T; loading: boolean }>(() =>
    keep && kept.has(key)
      ? { key, data: kept.get(key) as T, loading: false }
      : { key, data: initial, loading: true },
  );
  const run = useEffectEvent(query);
  const tables = options?.tables?.join(",") ?? "";
  const throttleMs = options?.throttleMs ?? 0;
  const visible = usePageVisible();
  const active = visible || (options?.whileHidden ?? false);

  useEffect(() => {
    if (!active) return;
    const show = (data: T) => {
      if (keep) remember(key, data);
      setState({ key, data, loading: false });
    };
    if (!tables) {
      const subscription = liveQuery(() => run()).subscribe({
        next: show,
        error: () => setState((s) => ({ ...s, key, loading: false })),
      });
      return () => subscription.unsubscribe();
    }
    return throttledLive(tables.split(","), throttleMs, run, {
      next: show,
      error: () => setState((s) => ({ ...s, key, loading: false })),
    });
  }, [key, tables, throttleMs, keep, active]);

  if (state.key === key) return { data: state.data, loading: state.loading };
  // A new key shows its remembered result, or the previous data as loading until the new one arrives.
  if (keep && kept.has(key)) return { data: kept.get(key) as T, loading: false };
  return { data: state.data, loading: true };
}

/** True when a Dexie change set ("idb://db/table/index" keys) touches one of the tables. */
export function touches(parts: Record<string, unknown>, tables: readonly string[]): boolean {
  return Object.keys(parts).some((part) =>
    tables.some((table) => part.includes(`/${table}/`) || part.endsWith(`/${table}`)),
  );
}

/** The pause before a query runs again: at least `throttleMs`, and four times what it took. Pure, for tests. */
export const restAfter = (throttleMs: number, tookMs: number): number => Math.max(throttleMs, tookMs * 4);

function throttledLive<T>(
  tables: readonly string[],
  throttleMs: number,
  query: () => Promise<T>,
  sink: { next: (data: T) => void; error: () => void },
): () => void {
  let stopped = false;
  let running = false;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastRun = 0;
  let rest = throttleMs;

  const execute = async () => {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    lastRun = Date.now();
    try {
      const data = await query();
      if (!stopped) sink.next(data);
    } catch {
      if (!stopped) sink.error();
    } finally {
      running = false;
      rest = restAfter(throttleMs, Date.now() - lastRun);
      if (again) {
        again = false;
        schedule();
      }
    }
  };
  const schedule = () => {
    if (stopped || timer) return;
    const wait = Math.max(0, lastRun + rest - Date.now());
    timer = setTimeout(() => {
      timer = undefined;
      void execute();
    }, wait);
  };
  const onChange = (parts: Record<string, unknown>) => {
    if (touches(parts, tables)) schedule();
  };

  Dexie.on("storagemutated", onChange);
  void execute();
  return () => {
    stopped = true;
    clearTimeout(timer);
    Dexie.on("storagemutated").unsubscribe(onChange);
  };
}
