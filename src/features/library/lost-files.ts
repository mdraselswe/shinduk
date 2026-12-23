import { telegram } from "@/infrastructure/telegram";
import { changedNow } from "./changed";
import { getMeta, libraryDb, markDirty, META, setMeta } from "./db";
import { rememberDeleted } from "./library-service";
import type { FileEntry } from "./types";

/**
 * Files the library lists but Telegram no longer has: someone deleted the
 * message in Telegram itself. A backup check (src/features/backup-check) finds
 * them; this keeps the list and puts a new copy in their place.
 */

/** Offline a question waits for the internet; whoever asked should hear that it isn't answered. */
const ANSWER_MS = 60_000;
async function answered<T>(question: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("telegram-silent")), ANSWER_MS);
  });
  try {
    return await Promise.race([question, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Which of these files have lost a part on Telegram. Throws when Telegram can't be asked. */
export async function lostOnTelegram(
  entries: readonly Pick<FileEntry, "id" | "parts">[],
  /** Called before each question to Telegram (100 messages each). */
  before: () => Promise<void> = () => Promise.resolve(),
): Promise<Set<string>> {
  const byChat = new Map<number, Map<number, string[]>>();
  for (const { id, parts } of entries) {
    for (const { chatId, messageId } of parts) {
      const chat = byChat.get(chatId) ?? new Map<number, string[]>();
      byChat.set(chatId, chat);
      // Files with the same content share one message.
      chat.set(messageId, [...(chat.get(messageId) ?? []), id]);
    }
  }
  const lost = new Set<string>();
  for (const [chatId, messages] of byChat) {
    const ids = [...messages.keys()];
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i + 100);
      await before();
      const found = await answered(telegram().getDocuments(chatId, batch));
      if (found.length !== batch.length) throw new Error("telegram-answer");
      batch.forEach((messageId, n) => {
        if (found[n] === null) for (const id of messages.get(messageId) ?? []) lost.add(id);
      });
    }
  }
  return lost;
}

/** Ids of the files found missing, as the last backup check left them. */
export async function lostIds(): Promise<ReadonlySet<string>> {
  return new Set((await getMeta<string[]>(META.lostFiles)) ?? []);
}

export async function setLostIds(ids: Iterable<string>): Promise<void> {
  await setMeta(META.lostFiles, [...ids]);
}

/** Files whose copy was just seen on Telegram, and when. */
const seen = new Map<string, number>();
const SEEN_FOR_MS = 10 * 60_000;

/**
 * Is this file's copy still on Telegram? Asked before another file is pointed
 * at it: another device may have deleted it for good and not been heard yet.
 * One that is gone joins the list of missing files. Throws when Telegram can't be asked.
 */
export async function stillOnTelegram(file: Pick<FileEntry, "id" | "parts">): Promise<boolean> {
  if (Date.now() - (seen.get(file.id) ?? 0) < SEEN_FOR_MS) return true;
  const gone = await lostOnTelegram([file]);
  if (gone.size) {
    await setLostIds(new Set([...(await lostIds()), ...gone]));
    return false;
  }
  if (seen.size > 5000) seen.clear();
  seen.set(file.id, Date.now());
  return true;
}

/** The files found missing that are still in the library. */
export async function lostFiles(): Promise<FileEntry[]> {
  const ids = [...(await lostIds())];
  if (!ids.length) return [];
  const rows = await libraryDb().files.bulkGet(ids);
  return rows.filter((f): f is FileEntry => f !== undefined && !f.trashedAt);
}

/** What a new copy brings; where the file is and what the person did with it stay the lost one's. */
export type NewCopy = Pick<FileEntry, "size" | "hash" | "quick" | "parts" | "uploadedAt">;

/**
 * Gives lost files their new copy. Each gets a new id, and the old one counts
 * as deleted for good: that is how the person's other devices take it over.
 * `firstId`: the id the first file's new messages carry.
 */
export async function replaceLost(
  files: readonly FileEntry[],
  copy: NewCopy,
  firstId: string = crypto.randomUUID(),
): Promise<void> {
  if (!files.length) return;
  const db = libraryDb();
  const now = Date.now();
  const tables = [db.files, db.thumbs, db.albums, db.albumItems, db.faces, db.faceScans, db.meta];
  await db.transaction("rw", tables, async () => {
    for (const [i, old] of files.entries()) {
      const id = i === 0 ? firstId : crypto.randomUUID();
      await db.files.delete(old.id);
      await db.files.put({ ...old, ...copy, id, changedAt: now });
      // Its earlier versions stay its own.
      await db.files
        .where("replacedBy")
        .equals(old.id)
        .modify((f) => {
          Object.assign(f, changedNow(f, ["trash"], now), { replacedBy: id });
        });
      const thumb = await db.thumbs.get(old.id);
      if (thumb) {
        await db.thumbs.delete(old.id);
        await db.thumbs.put({ ...thumb, fileId: id });
      }
      const items = await db.albumItems.where("fileId").equals(old.id).toArray();
      await db.albumItems.where("fileId").equals(old.id).delete();
      await db.albumItems.bulkPut(items.map((item) => ({ ...item, fileId: id })));
      for (const { albumId } of items) {
        const album = await db.albums.get(albumId);
        await db.albums.update(albumId, {
          updatedAt: now,
          ...(album?.coverFileId === old.id ? { coverFileId: id, coverAt: now } : {}),
        });
      }
      await db.faces.where("fileId").equals(old.id).modify({ fileId: id });
      const scan = await db.faceScans.get(old.id);
      if (scan) {
        await db.faceScans.delete(old.id);
        await db.faceScans.put({ ...scan, fileId: id });
      }
    }
    const replaced = new Set(files.map((f) => f.id));
    await rememberDeleted([...replaced]);
    await setLostIds([...(await lostIds())].filter((id) => !replaced.has(id)));
  });
  await markDirty();
}
