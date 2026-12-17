"use client";

import Dexie, { liveQuery } from "dexie";
import { useEffect, useEffectEvent, useState } from "react";

export interface LiveOptions {
  /**
   * For heavy queries (whole-table counts and sums): instead of re-running on
   * every write, re-run at most once per `throttleMs` after a write to one of
   * these tables, in this tab or another. Keeps the UI smooth while hundreds
   * of uploads update the queue.
   */
  tables: readonly string[];
  throttleMs: number;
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
  const [state, setState] = useState<{ key: string; data: T; loading: boolean }>({
    key,
    data: initial,
    loading: true,
  });
  const run = useEffectEvent(query);
  const tables = options?.tables.join(",") ?? "";
  const throttleMs = options?.throttleMs ?? 0;

  useEffect(() => {
    if (!tables) {
      const subscription = liveQuery(() => run()).subscribe({
        next: (data) => setState({ key, data, loading: false }),
        error: () => setState((s) => ({ ...s, key, loading: false })),
      });
      return () => subscription.unsubscribe();
    }
    return throttledLive(tables.split(","), throttleMs, run, {
      next: (data) => setState({ key, data, loading: false }),
      error: () => setState((s) => ({ ...s, key, loading: false })),
    });
  }, [key, tables, throttleMs]);

  // A new key shows the previous data as loading until the new result arrives.
  return state.key === key
    ? { data: state.data, loading: state.loading }
    : { data: state.data, loading: true };
}

/** True when a Dexie change set ("idb://db/table/index" keys) touches one of the tables. */
export function touches(parts: Record<string, unknown>, tables: readonly string[]): boolean {
  return Object.keys(parts).some((part) =>
    tables.some((table) => part.includes(`/${table}/`) || part.endsWith(`/${table}`)),
  );
}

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
      if (again) {
        again = false;
        schedule();
      }
    }
  };
  const schedule = () => {
    if (stopped || timer) return;
    const wait = Math.max(0, lastRun + throttleMs - Date.now());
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
