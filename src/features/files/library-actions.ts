"use client";

import {
  changedNow,
  forgetOnDisk,
  giveUpLights,
  libraryDb,
  logActivity,
  markDirty,
  rememberDeleted,
  syncFromOtherDevices,
} from "@/features/library";
import { telegram } from "@/infrastructure/telegram";
import { forgetOpened } from "./opened-store";
import { withEarlierVersions } from "./versions";

/** Changes to the library made from the browser: favourites, trash, restore, delete for good. */

export async function setFavorite(ids: readonly string[], favorite: boolean): Promise<void> {
  await libraryDb()
    .files.where("id")
    .anyOf([...ids])
    .modify((f) => {
      Object.assign(f, changedNow(f, ["star"], Date.now()), { favorite });
    });
  await markDirty();
}

export async function moveToTrash(ids: readonly string[]): Promise<void> {
  const now = Date.now();
  await libraryDb()
    .files.where("id")
    .anyOf([...ids])
    .modify((f) => {
      Object.assign(f, changedNow(f, ["trash"], now), { trashedAt: now });
    });
  await logActivity({ kind: "delete", text: "trash", count: ids.length });
  await markDirty();
}

export async function restoreFromTrash(ids: readonly string[]): Promise<void> {
  await libraryDb()
    .files.where("id")
    .anyOf([...ids])
    .modify((f) => {
      Object.assign(f, changedNow(f, ["trash"], Date.now()), { trashedAt: null });
    });
  await logActivity({ kind: "restore", text: "restore", count: ids.length });
  await markDirty();
}

const partKey = (chatId: number, messageId: number) => `${String(chatId)}:${String(messageId)}`;

/**
 * Removes files from the index and their messages from Telegram. A message
 * that another (kept) entry still points to, a deduplicated copy, stays.
 * A file's earlier versions go with it. Other devices are heard first: a file
 * added there may use the very same message. When they can't be, it throws
 * and nothing is deleted.
 */
export async function deleteForever(ids: readonly string[]): Promise<{ deleted: number; kept: number }> {
  const db = libraryDb();
  await syncFromOtherDevices();
  const doomed = await db.files
    .where("id")
    .anyOf(await withEarlierVersions(ids))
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
  // A small copy of a deleted photo must not stay behind either.
  for (const { chatId, messageId } of await giveUpLights(doomed))
    byChat.set(chatId, [...(byChat.get(chatId) ?? []), messageId]);
  for (const [chatId, messageIds] of byChat) await telegram().deleteMessages(chatId, messageIds);
  await db.transaction("rw", [db.files, db.thumbs, db.albumItems], async () => {
    await db.files.bulkDelete([...doomedIds]);
    await db.thumbs.bulkDelete([...doomedIds]);
    // Albums only list files: a file gone for good leaves them too.
    await db.albumItems
      .where("fileId")
      .anyOf([...doomedIds])
      .delete();
  });
  await forgetOpened([...doomedIds]).catch(() => undefined);
  // Other devices drop these too, and their backups never bring them back.
  await rememberDeleted([...doomedIds]);
  await forgetOnDisk(doomed);
  await logActivity({ kind: "delete", text: "delete", count: doomed.length });
  await markDirty();
  return { deleted: doomed.length, kept };
}

/**
 * Takes files whose Telegram messages are already gone out of the list
 * (deleted for good on another device before this one heard). Nothing is
 * sent to Telegram; other devices drop them too.
 */
export async function forgetMissing(ids: readonly string[]): Promise<void> {
  const db = libraryDb();
  const leaving = (await db.files.bulkGet([...ids])).filter((f) => f !== undefined);
  await db.transaction("rw", [db.files, db.thumbs, db.albumItems], async () => {
    await db.files.bulkDelete([...ids]);
    await db.thumbs.bulkDelete([...ids]);
    await db.albumItems
      .where("fileId")
      .anyOf([...ids])
      .delete();
  });
  await forgetOpened(ids).catch(() => undefined);
  await rememberDeleted(ids);
  await forgetOnDisk(leaving);
  await logActivity({ kind: "delete", text: "delete", count: ids.length });
  await markDirty();
}
