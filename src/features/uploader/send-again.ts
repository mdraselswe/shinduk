import { diskPathOf, libraryDb, type FileEntry, type QueueItem } from "@/features/library";
import { mapLimit } from "@/lib/concurrency";
import { uploadEngine } from "./engine";
import { fileFromSource } from "./sources";

/** Files whose copy on Telegram is gone, when the original is still in its folder on this device. */

async function original(entry: FileEntry): Promise<File | null> {
  if (entry.vault) return null;
  const file = await fileFromSource(entry.sourceId, diskPathOf(entry)).catch(() => null);
  return file?.size === entry.size ? file : null;
}

export async function filesStillHere(entries: readonly FileEntry[]): Promise<FileEntry[]> {
  const found = await mapLimit(entries, 4, original);
  return entries.filter((_, i) => found[i] !== null);
}

/**
 * Puts them in the queue again. The engine knows they are missing, so it sends
 * them instead of skipping what it has. Returns how many.
 */
export async function sendAgain(entries: readonly FileEntry[]): Promise<number> {
  const db = libraryDb();
  const files = await mapLimit(entries, 4, original);
  const now = Date.now();
  const items: QueueItem[] = [];
  for (const [i, entry] of entries.entries()) {
    const file = files[i];
    if (!file) continue;
    const path = diskPathOf(entry);
    const waiting = await db.queue
      .where("[sourceId+path]")
      .equals([entry.sourceId, path])
      .filter((q) => q.state !== "done" && q.state !== "skipped")
      .first();
    if (waiting) continue;
    items.push({
      id: crypto.randomUUID(),
      sourceId: entry.sourceId,
      path,
      name: file.name,
      size: file.size,
      lastModified: file.lastModified,
      state: "queued",
      uploaded: 0,
      attempts: 0,
      error: null,
      createdAt: now,
      updatedAt: now,
    });
  }
  await db.queue.bulkPut(items);
  uploadEngine.kick();
  return items.length;
}
