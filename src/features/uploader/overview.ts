import { libraryDb, type QueueItem, type QueueState, type Source } from "@/features/library";

/**
 * What the Upload screen shows, in two parts. The queue part runs every
 * second during uploads, so it reads only what it shows (index counts, the
 * unfinished items, the latest finished ones). The library totals walk every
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

const WAITING: QueueState[] = ["uploading", "reading", "queued", "paused"];
const FINISHED: QueueState[] = ["done", "skipped"];

export async function loadQueueOverview(): Promise<QueueOverview> {
  const db = libraryDb();
  const count = (states: QueueState[]) => db.queue.where("state").anyOf(states).count();
  const [sources, waiting, failed, finished, open] = await Promise.all([
    db.sources.filter((s) => s.kind !== "vault" && !s.removedAt).toArray(),
    count(WAITING),
    count(["failed"]),
    count(FINISHED),
    db.queue
      .where("state")
      .anyOf([...WAITING, "failed"])
      .toArray(),
  ]);
  open.sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.updatedAt - a.updatedAt);
  const lost = open.filter((q) => q.state === "failed" && (q.error === "repick" || q.error === "unreadable"));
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
    counts: { waiting, failed, finished },
    lost: lost.length,
  };
}

export async function loadLibraryStats(): Promise<LibraryStats> {
  const db = libraryDb();
  const stats: LibraryStats["stats"] = {};
  let lastUploadAt: number | null = null;
  await db.files.each((f) => {
    if (f.trashedAt) return;
    if (!f.vault && (lastUploadAt === null || f.uploadedAt > lastUploadAt)) lastUploadAt = f.uploadedAt;
    const s = (stats[f.sourceId] ??= { files: 0, bytes: 0 });
    s.files += 1;
    s.bytes += f.size;
  });
  return { stats, lastUploadAt };
}
