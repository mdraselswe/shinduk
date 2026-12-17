"use client";

import { libraryDb, logActivity, markDirty, type FileEntry } from "@/features/library";
import { telegram } from "@/infrastructure/telegram";

/** Changes to the library made from the browser: favourites, trash, restore, delete for good. */

export async function setFavorite(ids: readonly string[], favorite: boolean): Promise<void> {
  await libraryDb()
    .files.where("id")
    .anyOf([...ids])
    .modify({ favorite });
  await markDirty();
}

export async function moveToTrash(ids: readonly string[]): Promise<void> {
  const now = Date.now();
  await libraryDb()
    .files.where("id")
    .anyOf([...ids])
    .modify({ trashedAt: now });
  await logActivity({ kind: "delete", text: "trash", count: ids.length });
  await markDirty();
}

export async function restoreFromTrash(ids: readonly string[]): Promise<void> {
  await libraryDb()
    .files.where("id")
    .anyOf([...ids])
    .modify({ trashedAt: null });
  await logActivity({ kind: "restore", text: "restore", count: ids.length });
  await markDirty();
}

const partKey = (chatId: number, messageId: number) => `${String(chatId)}:${String(messageId)}`;

/**
 * Removes files from the index and their messages from Telegram. A message
 * that another (kept) entry still points to, a deduplicated copy, stays.
 */
export async function deleteForever(ids: readonly string[]): Promise<{ deleted: number; kept: number }> {
  const db = libraryDb();
  const doomed = await db.files
    .where("id")
    .anyOf([...ids])
    .toArray();
  const doomedIds = new Set(doomed.map((f) => f.id));
  const inUse = new Set<string>();
  await db.files.each((f) => {
    if (doomedIds.has(f.id)) return;
    for (const p of f.parts) inUse.add(partKey(p.chatId, p.messageId));
  });
  const byChat = new Map<number, number[]>();
  let kept = 0;
  for (const f of doomed) {
    let shared = false;
    for (const p of f.parts) {
      if (inUse.has(partKey(p.chatId, p.messageId))) {
        shared = true;
        continue;
      }
      const list = byChat.get(p.chatId) ?? [];
      list.push(p.messageId);
      byChat.set(p.chatId, list);
    }
    if (shared) kept += 1;
  }
  for (const [chatId, messageIds] of byChat) await telegram().deleteMessages(chatId, messageIds);
  await db.transaction("rw", [db.files, db.thumbs], async () => {
    await db.files.bulkDelete([...doomedIds]);
    await db.thumbs.bulkDelete([...doomedIds]);
  });
  await logActivity({ kind: "delete", text: "delete", count: doomed.length });
  await markDirty();
  return { deleted: doomed.length, kept };
}

export interface LibraryStats {
  files: number;
  bytes: number;
  media: number;
  lastUpload: number | null;
}

export async function libraryStats(): Promise<LibraryStats> {
  let files = 0;
  let bytes = 0;
  let media = 0;
  let lastUpload: number | null = null;
  await libraryDb().files.each((f: FileEntry) => {
    if (f.trashedAt || f.vault) return;
    files += 1;
    bytes += f.size;
    if (f.kind === "photo" || f.kind === "video") media += 1;
    if (lastUpload === null || f.uploadedAt > lastUpload) lastUpload = f.uploadedAt;
  });
  return { files, bytes, media, lastUpload };
}
