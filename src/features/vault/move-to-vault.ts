"use client";

import { deleteForever, fileAsFile } from "@/features/files";
import {
  diskPathOf,
  getMeta,
  libraryDb,
  logActivity,
  markDirty,
  META,
  vaultedKey,
  type FileEntry,
  type QueueItem,
} from "@/features/library";
import { revokeShare } from "@/features/share";
import { ensureDeviceSource, hashOffThread, uploadEngine } from "@/features/uploader";
import { decryptName, forgetUploadedNames, isVaultUnlocked, vaultKey } from "./vault-store";

/**
 * Moving library files into the vault (docs/adr/0013). The plain copy is
 * downloaded, queued for the vault (encrypted on this device like any vault
 * upload), and only once the vault copy is up are the plain Telegram messages
 * deleted: a move that stops half-way leaves the file where it was. Copies of
 * the same content in other folders go too, or the plain message would stay.
 * The files on the person's devices are never touched; their folders stop
 * backing them up (`Source.vaulted`).
 */

export interface MovePlan {
  /** Groups of entries with the same content; the first is downloaded. */
  groups: FileEntry[][];
  /** Picked, but not movable: in the vault already, or a copy in one of the person's own chats. */
  left: number;
}

const inLibrary = (f: FileEntry, chatId: number) =>
  f.parts.length > 0 && f.parts.every((p) => p.chatId === chatId);

/** What would move: pure apart from reading the library. */
export async function planMove(entries: readonly FileEntry[]): Promise<MovePlan> {
  const db = libraryDb();
  const chatId = await getMeta<number>(META.libraryChatId);
  if (!chatId) return { groups: [], left: entries.length };
  const moving = new Set(
    (await db.queue.toArray()).flatMap((q) => (q.moveFrom && q.state !== "done" ? q.moveFrom : [])),
  );
  const taken = new Set<string>();
  const groups: FileEntry[][] = [];
  let left = 0;
  for (const entry of entries) {
    if (taken.has(entry.id)) continue;
    if (entry.vault || moving.has(entry.id) || !inLibrary(entry, chatId)) {
      left += 1;
      continue;
    }
    // Trashed copies too: their message is the same plain file.
    const twins = entry.hash
      ? (await db.files.where("hash").equals(entry.hash).toArray()).filter(
          (f) => f.id !== entry.id && !f.vault && !moving.has(f.id) && inLibrary(f, chatId),
        )
      : [];
    const group = [entry, ...twins].filter((f) => !taken.has(f.id));
    for (const f of group) taken.add(f.id);
    groups.push(group);
  }
  return { groups, left };
}

/** Downloaded copies wait on this device for their upload: no more than this at a time. */
const WAITING_BYTES = 512 * 1024 * 1024;

/** Until the vault uploads catch up; a queue that stands still is not waited for. */
async function roomForMore(): Promise<void> {
  for (;;) {
    const { running, paused, holding } = uploadEngine.getSnapshot();
    if (!running || paused || holding) return;
    let bytes = 0;
    await libraryDb()
      .queue.filter((q) => Boolean(q.moveFrom?.length) && q.state !== "done" && q.state !== "failed")
      .each((q) => {
        bytes += q.size;
      });
    if (bytes < WAITING_BYTES) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/** The downloaded copy is the file that was backed up: the plain one is deleted on the strength of it. */
async function isSameFile(copy: File, entry: FileEntry): Promise<boolean> {
  if (copy.size !== entry.size) return false;
  return !entry.hash || (await hashOffThread(copy)) === entry.hash;
}

/**
 * The picked files that aren't in the vault yet. Its files have no fingerprint
 * (they would tell what is in it), so name, size and date decide together.
 */
export async function notInVault(files: readonly File[]): Promise<File[]> {
  const sizes = new Set(files.map((f) => f.size));
  const there = new Set<string>();
  const inside = await libraryDb()
    .files.filter((f) => f.vault && !f.trashedAt && sizes.has(f.size))
    .toArray();
  for (const f of inside) there.add(`${String(f.size)}:${String(f.modifiedAt)}:${await decryptName(f.name)}`);
  return files.filter((f) => !there.has(`${String(f.size)}:${String(f.lastModified)}:${f.name}`));
}

/**
 * Downloads each file and queues it for the vault. `onProgress` counts files.
 * Needs the vault open. Returns how many were queued, and how many were left
 * where they are because the download didn't match the file.
 */
export async function moveToVault(
  plan: MovePlan,
  label: string,
  onProgress?: (done: number, total: number) => void,
): Promise<{ queued: number; damaged: number }> {
  if (!vaultKey()) throw new Error("vault-locked");
  const db = libraryDb();
  const source = await ensureDeviceSource("vault", label);
  let queued = 0;
  let damaged = 0;
  for (const [index, group] of plan.groups.entries()) {
    const [first] = group;
    if (!first) continue;
    await roomForMore();
    const file = await fileAsFile(first, first.name);
    if (!(await isSameFile(file, first))) {
      damaged += 1;
      onProgress?.(index + 1, plan.groups.length);
      continue;
    }
    const now = Date.now();
    const item: QueueItem = {
      id: crypto.randomUUID(),
      sourceId: source.id,
      path: first.path,
      name: first.name,
      size: file.size,
      lastModified: first.modifiedAt,
      state: "queued",
      uploaded: 0,
      attempts: 0,
      error: null,
      createdAt: now,
      updatedAt: now,
      blob: file,
      moveFrom: group.map((f) => f.id),
    };
    await db.queue.add(item);
    queued += 1;
    onProgress?.(index + 1, plan.groups.length);
    uploadEngine.kick();
  }
  return { queued, damaged };
}

/** The names of moved files leave the upload list and the activity log of this device. */
async function forgetNames(names: ReadonlySet<string>, ids: ReadonlySet<string>): Promise<void> {
  const db = libraryDb();
  await db.queue
    .where("state")
    .anyOf("done", "skipped", "failed")
    .filter((q) => !q.moveFrom?.length && q.fileId !== undefined && ids.has(q.fileId))
    .delete();
  const texts = new Set([...names].flatMap((name) => [`upload.failed:${name}`, `share:${name}`]));
  await db.activity.filter((a) => texts.has(a.text)).delete();
}

/**
 * For each move whose vault copy is up: keep the folders from backing the
 * files up again, end share links to them, and delete the plain copies for
 * good (their earlier versions too). Returns how many files left the library.
 */
export async function finishMoves(): Promise<number> {
  const db = libraryDb();
  const done = await db.queue.filter((q) => Boolean(q.moveFrom?.length) && q.state === "done").toArray();
  let moved = 0;
  for (const item of done) {
    const copy = item.fileId ? await db.files.get(item.fileId) : undefined;
    // No vault copy after all: the plain files stay, nothing is lost.
    if (!copy?.vault || !copy.parts.length) {
      await db.queue.update(item.id, { moveFrom: undefined });
      continue;
    }
    const originals = (await db.files.bulkGet(item.moveFrom ?? [])).filter(
      (f): f is FileEntry => f !== undefined && !f.vault,
    );
    const bySource = new Map<string, string[]>();
    for (const f of originals) {
      const list = bySource.get(f.sourceId) ?? [];
      list.push(await vaultedKey(diskPathOf(f)));
      bySource.set(f.sourceId, list);
    }
    for (const [sourceId, keys] of bySource) {
      const source = await db.sources.get(sourceId);
      if (!source || source.kind !== "folder") continue;
      await db.sources.update(sourceId, { vaulted: [...new Set([...(source.vaulted ?? []), ...keys])] });
    }
    const ids = new Set(originals.map((f) => f.id));
    const names = new Set([item.name, ...originals.map((f) => f.name)]);
    const now = Date.now();
    for (const share of await db.shares.toArray()) {
      if (!share.fileIds.some((id) => ids.has(id))) continue;
      if (share.expiresAt > now) await revokeShare(share).catch(() => undefined);
      // The list of links would go on naming it.
      await db.shares.update(share.id, { name: "🔐" });
    }
    if (ids.size) await deleteForever([...ids]);
    await forgetNames(names, ids);
    await db.queue.delete(item.id);
    moved += ids.size;
  }
  if (!isVaultUnlocked()) await forgetUploadedNames();
  if (moved) {
    await logActivity({ kind: "vault", text: "vaultMove", count: moved });
    await markDirty();
  }
  return moved;
}
