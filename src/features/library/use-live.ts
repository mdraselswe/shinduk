"use client";

import { liveQuery } from "dexie";
import { useEffect, useEffectEvent, useState } from "react";

/**
 * Re-runs an IndexedDB query whenever the tables it read change (Dexie
 * liveQuery), in this tab or another. `key` names the query's inputs: change
 * it to run a different query.
 */
export function useLive<T>(key: string, query: () => Promise<T>, initial: T): { data: T; loading: boolean } {
  const [state, setState] = useState<{ key: string; data: T; loading: boolean }>({
    key,
    data: initial,
    loading: true,
  });
  const run = useEffectEvent(query);

  useEffect(() => {
    const subscription = liveQuery(() => run()).subscribe({
      next: (data) => setState({ key, data, loading: false }),
      error: () => setState((s) => ({ ...s, key, loading: false })),
    });
    return () => subscription.unsubscribe();
  }, [key]);

  // A new key shows the previous data as loading until the new result arrives.
  return state.key === key
    ? { data: state.data, loading: state.loading }
    : { data: state.data, loading: true };
}
