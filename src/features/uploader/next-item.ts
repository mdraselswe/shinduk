import { Dexie } from "dexie";
import type { LibraryDb, QueueItem } from "@/features/library";

/** Photos and small files go first, so progress moves quickly; big videos follow. */
export const SMALL_FIRST_BYTES = 20 * 1024 * 1024;

/** Rows looked at first, and then at a time: the next file is nearly always among the first few. */
const FIRST_LOOK = 20;
const LOOK = 500;

/**
 * The next waiting file that is `ready`: the oldest small one, else the
 * oldest. Reads from the front of the queue only as far as it has to, so a
 * queue of 20,000 photos costs no more than one of 20.
 */
export async function nextQueued(
  queue: LibraryDb["queue"],
  ready: (item: QueueItem) => boolean,
): Promise<QueueItem | undefined> {
  let oldest: QueueItem | undefined;
  let after: unknown[] = ["queued", Dexie.minKey];
  for (let limit = FIRST_LOOK; ; limit = LOOK) {
    const rows = await queue
      .where("[state+createdAt+id]")
      .between(after, ["queued", Dexie.maxKey], false)
      .limit(limit)
      .toArray();
    for (const item of rows) {
      if (!ready(item)) continue;
      if (item.size <= SMALL_FIRST_BYTES) return item;
      oldest ??= item;
    }
    const last = rows.at(-1);
    if (!last || rows.length < limit) return oldest;
    after = ["queued", last.createdAt, last.id];
  }
}
