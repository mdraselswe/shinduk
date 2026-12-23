import { liveQuery } from "dexie";
import { libraryDb } from "@/features/library";
import { uploadEngine } from "./engine";
import { folderPermission, letGoOfStopped, scanFolderSource, watchFolder } from "./sources";

/**
 * Keeps every "Keep in sync" folder backed up without anyone pressing a button.
 * A folder is looked through when Shinduk starts, when it is added or gets its
 * access back, when the browser reports a change in it, when the internet comes
 * back, after the computer slept, and every 15 minutes in case all that missed
 * something. The upload queue then does the sending.
 */

const RESCAN_EVERY = 15 * 60_000;
/** Coming back to the app, or online, looks again only after this long. */
const MIN_GAP = 60_000;
/**
 * A file still being written is looked at again after these: each look walks the
 * whole folder, so a long recording or download is not chased every ten seconds.
 */
const SETTLE_AGAIN = [10_000, 60_000, 5 * 60_000] as const;
/** The wait before look number `n` (from 0) at a folder where nothing got ready meanwhile. Pure, for tests. */
export const settleWait = (n: number): number => SETTLE_AGAIN[Math.min(n, SETTLE_AGAIN.length - 1)] ?? 10_000;
/** The clock is checked this often; a much longer step means the computer slept. */
const TICK = 30_000;

/** The computer slept: the timer came far later than asked. Pure, for tests. */
export function wokeUp(previousTick: number, now: number, every = TICK): boolean {
  return now - previousTick > every * 4;
}

let lookNow: (() => Promise<number>) | null = null;

/**
 * Looks through every synced folder now; done when all are. Returns how much
 * needs another look (files still being written, folders that couldn't be
 * read), or null before the sync has started.
 */
export async function syncFoldersNow(): Promise<number | null> {
  return lookNow ? await lookNow() : null;
}

export function startFolderSync(): () => void {
  let stopped = false;
  const scanning = new Set<string>();
  const again = new Set<string>();
  const lastScan = new Map<string, number>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Looks in a row that found only files still being written. */
  const waits = new Map<string, number>();
  /** Watched folders, with the function that stops watching (null: the browser can't watch). */
  const watched = new Map<string, (() => void) | null>();

  /** One look at a time per folder; a change during it means one more look afterwards. Returns what needs that. */
  const scan = async (id: string): Promise<number> => {
    if (stopped) return 1;
    if (scanning.has(id)) {
      again.add(id);
      return 1;
    }
    scanning.add(id);
    lastScan.set(id, Date.now());
    try {
      const result = await scanFolderSource(id);
      if (result.queued) uploadEngine.kick();
      const before = result.queued ? 0 : (waits.get(id) ?? 0);
      if (result.settling) {
        waits.set(id, before + 1);
        later(id, settleWait(before));
      } else waits.delete(id);
      return result.settling;
    } catch (error) {
      console.warn("Folder could not be checked:", error);
      return 1;
    } finally {
      scanning.delete(id);
      if (again.delete(id)) later(id, 1000);
    }
  };
  const later = (id: string, ms: number) => {
    if (stopped) return;
    clearTimeout(timers.get(id));
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id);
        if (watched.has(id)) void scan(id);
      }, ms),
    );
  };
  const scanAll = (minGap = 0) => {
    for (const id of watched.keys()) if (Date.now() - (lastScan.get(id) ?? 0) >= minGap) void scan(id);
  };

  /** Starts with folders that are new, switched on or allowed again; lets go of the others. */
  let reconciling: Promise<void> = Promise.resolve();
  const reconcile = () => {
    reconciling = reconciling
      .then(async () => {
        if (stopped) return;
        await letGoOfStopped();
        const sources = await libraryDb().sources.where("kind").equals("folder").toArray();
        const wanted = new Set<string>();
        for (const source of sources) {
          if (source.autoSync && !source.removedAt && (await folderPermission(source.id)) === "granted")
            wanted.add(source.id);
        }
        for (const [id, stop] of watched) {
          if (wanted.has(id)) continue;
          stop?.();
          watched.delete(id);
        }
        for (const id of wanted) {
          if (watched.has(id)) continue;
          watched.set(id, null);
          const stop = await watchFolder(id, () => void scan(id)).catch(() => null);
          // Stopped, or let go of, while the browser was setting up the watch.
          if (stopped) stop?.();
          else watched.set(id, stop);
          void scan(id);
        }
      })
      .catch((error: unknown) => console.warn("Folder sync:", error));
  };

  // Only what decides which folders to watch: a finished scan must not start this again.
  const subscription = liveQuery(async () => {
    const db = libraryDb();
    const [sources, handles] = await Promise.all([
      db.sources.where("kind").equals("folder").toArray(),
      db.handles.toCollection().primaryKeys(),
    ]);
    return sources
      .map(
        (s) =>
          `${s.id}:${String(s.autoSync)}:${String(Boolean(s.removedAt))}:${String(handles.includes(s.id))}`,
      )
      .join(",");
  }).subscribe({ next: reconcile, error: (error: unknown) => console.warn("Folder sync:", error) });

  const onReturn = () => {
    if (document.visibilityState !== "visible") return;
    // Access may have been given meanwhile.
    reconcile();
    scanAll(MIN_GAP);
  };
  const onOnline = () => scanAll(MIN_GAP);
  document.addEventListener("visibilitychange", onReturn);
  window.addEventListener("online", onOnline);

  let tick = Date.now();
  let lastRound = Date.now();
  const clock = setInterval(() => {
    const now = Date.now();
    if (wokeUp(tick, now) || now - lastRound >= RESCAN_EVERY) {
      lastRound = now;
      reconcile();
      scanAll(MIN_GAP);
    }
    tick = now;
  }, TICK);

  lookNow = async () => {
    reconcile();
    await reconciling;
    const left = await Promise.all([...watched.keys()].map(scan));
    return left.reduce((a, b) => a + b, 0);
  };

  return () => {
    stopped = true;
    lookNow = null;
    subscription.unsubscribe();
    document.removeEventListener("visibilitychange", onReturn);
    window.removeEventListener("online", onOnline);
    clearInterval(clock);
    for (const timer of timers.values()) clearTimeout(timer);
    for (const stop of watched.values()) stop?.();
    watched.clear();
  };
}
