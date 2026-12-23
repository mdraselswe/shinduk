import { Dexie } from "dexie";
import {
  eachRow,
  libraryDb,
  rowsWith,
  type QueueItem,
  type QueueState,
  type Source,
} from "@/features/library";

/**
 * What the Upload screen shows, in two parts. The queue part runs every
 * second during uploads, so it reads only what it shows (index counts, the
 * files in work, the failed, and the latest waiting and finished ones). The library totals walk every
 * file, so they refresh less often.
 */

export interface QueueOverview {
  sources: Source[];
  /** At most QUEUE_SHOWN items: working first, then waiting, failed, finished. */
  queue: QueueItem[];
  counts: { waiting: number; failed: number; finished: number };
  /** Failed because the phone's file is gone (needs picking again). */
  lost: number;
}

export interface LibraryStats {
  stats: Record<string, { files: number; bytes: number }>;
  lastUploadAt: number | null;
}

export const QUEUE_SHOWN = 150;

const ORDER: Record<QueueState, number> = {
  uploading: 0,
  reading: 0,
  queued: 1,
  paused: 1,
  failed: 2,
  done: 3,
  skipped: 3,
};

export const WAITING_STATES: readonly QueueState[] = ["uploading", "reading", "queued", "paused"];
const FINISHED: readonly QueueState[] = ["done", "skipped"];

/** Finished rows are only news for a while; kept for ever, every folder check would read them all. */
const KEEP_FINISHED_MS = 3 * 24 * 60 * 60_000;

/** Takes finished files off the upload list after a few days. */
export async function dropOldFinished(now = Date.now()): Promise<number> {
  return (
    libraryDb()
      .queue.where("state")
      .anyOf([...FINISHED])
      // A move into the vault still needs its row to delete the plain copy.
      .filter((q) => !q.moveFrom?.length && now - q.updatedAt > KEEP_FINISHED_MS)
      .delete()
  );
}

/** How many files wait, failed and are finished, from the index alone. */
export async function countQueue(): Promise<{ waiting: number; failed: number; finished: number }> {
  const { queue } = libraryDb();
  const count = async (states: readonly QueueState[]) => {
    const each = await Promise.all(states.map((state) => queue.where("state").equals(state).count()));
    return each.reduce((sum, n) => sum + n, 0);
  };
  const [waiting, failed, finished] = await Promise.all([
    count(WAITING_STATES),
    count(["failed"]),
    count(FINISHED),
  ]);
  return { waiting, failed, finished };
}

/** Files of a folder that wait until the browser may read it again. */
export async function countWaitingForAccess(sourceId: string): Promise<number> {
  // Few files have an error, so this index is tiny whatever the queue's length.
  const stopped = await libraryDb().queue.where("error").equals("permission").toArray();
  return stopped.filter((q) => q.sourceId === sourceId && q.state === "queued").length;
}

/** Files of a source still to send, the failed ones too. */
export async function countUnfinished(sourceId: string): Promise<number> {
  const { queue } = libraryDb();
  const states: QueueState[] = [...WAITING_STATES, "failed"];
  const each = await Promise.all(
    states.map((state) => queue.where("[sourceId+state]").equals([sourceId, state]).count()),
  );
  return each.reduce((sum, n) => sum + n, 0);
}

/** The last touched files in one state, newest first. */
const newest = (state: QueueState, limit: number) =>
  libraryDb()
    .queue.where("[state+updatedAt]")
    .between([state, Dexie.minKey], [state, Dexie.maxKey])
    .reverse()
    .limit(limit)
    .toArray();

export async function loadQueueOverview(): Promise<QueueOverview> {
  const db = libraryDb();
  const [sources, counts, working, queued, paused, failed] = await Promise.all([
    db.sources.filter((s) => s.kind !== "vault" && !s.removedAt).toArray(),
    countQueue(),
    rowsWith(db.queue, "state", ["uploading", "reading"]),
    newest("queued", QUEUE_SHOWN),
    newest("paused", QUEUE_SHOWN),
    rowsWith(db.queue, "state", ["failed"]),
  ]);
  const open = [...working, ...queued, ...paused, ...failed];
  open.sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.updatedAt - a.updatedAt);
  const lost = failed.filter((q) => q.error === "repick" || q.error === "unreadable");
  const room = QUEUE_SHOWN - open.length;
  // Newest first by creation, stopping once there is enough: never the whole history.
  const done =
    room > 0
      ? await db.queue
          .orderBy("createdAt")
          .reverse()
          .filter((q) => FINISHED.includes(q.state))
          .limit(room)
          .toArray()
      : [];
  done.sort((a, b) => b.updatedAt - a.updatedAt);
  return {
    sources: sources.sort((a, b) => a.createdAt - b.createdAt),
    queue: [...open.slice(0, QUEUE_SHOWN), ...done],
    counts,
    lost: lost.length,
  };
}

export async function loadLibraryStats(): Promise<LibraryStats> {
  const db = libraryDb();
  const stats: LibraryStats["stats"] = {};
  let lastUploadAt: number | null = null;
  await eachRow(db.files, (f) => {
    if (f.trashedAt) return;
    if (!f.vault && (lastUploadAt === null || f.uploadedAt > lastUploadAt)) lastUploadAt = f.uploadedAt;
    const s = (stats[f.sourceId] ??= { files: 0, bytes: 0 });
    s.files += 1;
    s.bytes += f.size;
  });
  return { stats, lastUploadAt };
}
