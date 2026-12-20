import { doneRestoring } from "@/infrastructure/native";
import { restoreFiles, type RestoreItem, type RestoreResult } from "./restore-folder";

/** The one restore that may run at a time. It goes on while the person looks at other screens. */

let running: AbortController | null = null;
const listeners = new Set<() => void>();

function set(next: AbortController | null) {
  running = next;
  for (const listener of listeners) listener();
}

/** Closing the tab would cut it off: the browser asks first. */
const stay = (event: BeforeUnloadEvent) => event.preventDefault();

export const restoreTask = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Is one running? */
  getSnapshot: () => running !== null,
  serverSnapshot: () => false,
  stop: () => running?.abort(),
};

/** Null when the person stopped it. */
export async function runRestore(
  root: FileSystemDirectoryHandle,
  items: readonly RestoreItem[],
  onProgress: (done: number, total: number) => void,
): Promise<RestoreResult | null> {
  if (running) throw new Error("busy");
  const task = new AbortController();
  set(task);
  window.addEventListener("beforeunload", stay);
  try {
    return await restoreFiles(root, items, { onProgress, signal: task.signal });
  } catch (error) {
    if (task.signal.aborted) return null;
    throw error;
  } finally {
    window.removeEventListener("beforeunload", stay);
    doneRestoring();
    set(null);
  }
}
