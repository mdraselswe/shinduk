"use client";

import {
  buildCaption,
  changedNow,
  getMeta,
  isInside,
  joinPath,
  libraryDb,
  markDirty,
  META,
  parentPath,
  setMeta,
  type FileEntry,
  type Source,
} from "@/features/library";
import { site } from "@/config";
import { telegram } from "@/infrastructure/telegram";

/**
 * Renaming a folder. The index changes at once; Telegram follows in the
 * background: each file's caption carries its path (so "Rebuild from
 * Telegram" finds the new name), and a backup folder's topic gets the new title.
 */

export const FOLDER_NAME_MAX = 120;

export type RenameProblem = "empty" | "slash" | "long" | "exists" | "same";

/** Why a folder name can't be used, or null when it can. Pure, for tests. */
export function folderNameProblem(name: string): "empty" | "slash" | "long" | null {
  const clean = name.trim();
  if (!clean || clean === "." || clean === "..") return "empty";
  if (/[/\\]/.test(clean)) return "slash";
  if (clean.length > FOLDER_NAME_MAX) return "long";
  return null;
}

/** "Trip/Day 1/a.jpg" with "Trip" renamed to "Cox's Bazar" → "Cox's Bazar/Day 1/a.jpg". Pure, for tests. */
export function movedPath(path: string, from: string, to: string): string {
  return path === from ? to : `${to}${path.slice(from.length)}`;
}

/**
 * A backup folder from a PC mirrors the disk: renaming a folder inside it here
 * would make the next scan upload it again. Its own name can change; the rest
 * is renamed on the PC.
 */
export function canRenameFolder(source: Pick<Source, "kind">, folder: string): boolean {
  if (source.kind === "vault") return false;
  return folder === "" || source.kind !== "folder";
}

/** Renames a backup source (folder "") or a folder inside it. Returns the folder's new path. */
export async function renameFolder(sourceId: string, folder: string, newName: string): Promise<string> {
  const name = newName.trim();
  const problem = folderNameProblem(name);
  if (problem) throw new Error(problem);
  const db = libraryDb();
  const source = await db.sources.get(sourceId);
  if (!source || !canRenameFolder(source, folder)) throw new Error("not-allowed");

  if (folder === "") {
    if (name === source.label) throw new Error("same");
    await db.sources.update(sourceId, { label: name, changedAt: Date.now() });
    await markDirty();
    if (source.kind === "folder" && source.topicId) void renameTopic(source.topicId, name);
    return "";
  }

  const to = joinPath(parentPath(folder), name);
  if (to === folder) throw new Error("same");
  const moved: string[] = [];
  const now = Date.now();
  await db.transaction("rw", [db.files, db.queue], async () => {
    const taken = await db.files
      .where("sourceId")
      .equals(sourceId)
      .filter((f) => !f.trashedAt && isInside(f.path, to))
      .count();
    // A different capitalisation of the same folder is a rename; another folder's name is not.
    if (taken && to.toLowerCase() !== folder.toLowerCase()) throw new Error("exists");
    await db.files
      .where("sourceId")
      .equals(sourceId)
      .filter((f) => isInside(f.path, folder) && f.path !== folder)
      .modify((f) => {
        f.path = movedPath(f.path, folder, to);
        Object.assign(f, changedNow(f, ["place"], now));
        if (!f.vault) moved.push(f.id);
      });
    // Files still waiting to upload land in the new folder too.
    await db.queue
      .where("sourceId")
      .equals(sourceId)
      .filter((q) => isInside(q.path, folder) && q.state !== "done" && q.state !== "skipped")
      .modify((q) => {
        q.path = movedPath(q.path, folder, to);
      });
  });
  if (moved.length) {
    const waiting = (await getMeta<string[]>(META.captionEdits)) ?? [];
    await setMeta(META.captionEdits, [...new Set([...waiting, ...moved])]);
    void syncCaptions();
  }
  await markDirty();
  return to;
}

async function renameTopic(topicId: number, label: string) {
  const chatId = await getMeta<number>(META.libraryChatId);
  if (!chatId) return;
  try {
    const topics = await telegram().listTopics(chatId);
    const icon = topics.find((t) => t.id === topicId)?.title.split(" ")[0] ?? "📁";
    await telegram().renameTopic(chatId, topicId, `${icon} ${label}`.slice(0, 128));
  } catch (error) {
    // The index already has the new name; the topic keeps the old one until the next rename.
    console.error("Topic rename failed:", error);
  }
}

/** The caption a file's part carries, from its index entry (the same lines the uploader writes). */
export function captionFor(file: FileEntry, partIndex: number): string {
  const count = file.parts.length;
  const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: site.i18n.timeZone }).format(
    file.date,
  );
  return buildCaption(
    {
      id: file.id,
      src: file.sourceId,
      p: file.path,
      s: file.size,
      m: file.modifiedAt,
      ...(file.takenAt ? { t: file.takenAt } : {}),
      ...(file.hash ? { h: file.hash } : {}),
      ...(count > 1 ? { pi: partIndex, pc: count } : {}),
    },
    date,
  );
}

let syncing = false;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const partKey = (chatId: number, messageId: number) => `${String(chatId)}:${String(messageId)}`;

/**
 * Writes the new path into the captions of renamed files, one message at a
 * time (Telegram limits edits). The list lives in the index, so a closed app
 * carries on next time. A copy that shares its Telegram message with another
 * file (a duplicate) keeps the first file's caption.
 */
export async function syncCaptions(): Promise<void> {
  if (syncing || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
  syncing = true;
  try {
    // Nearly always nothing waits: then the whole library is not read (this runs every few minutes).
    if (((await getMeta<string[]>(META.captionEdits)) ?? []).length === 0) return;
    const db = libraryDb();
    // Which file first sent each Telegram message: a duplicate reuses the message and keeps that caption.
    const owners = new Map<string, { id: string; at: number }>();
    await db.files.each((f) => {
      for (const p of f.parts) {
        const key = partKey(p.chatId, p.messageId);
        const known = owners.get(key);
        if (!known || f.uploadedAt < known.at) owners.set(key, { id: f.id, at: f.uploadedAt });
      }
    });
    for (;;) {
      const waiting = (await getMeta<string[]>(META.captionEdits)) ?? [];
      const id = waiting[0];
      if (id === undefined) return;
      const file = await db.files.get(id);
      if (file && !file.vault && !file.trashedAt) {
        for (const [i, part] of file.parts.entries()) {
          if (owners.get(partKey(part.chatId, part.messageId))?.id !== file.id) continue;
          await editWithWait(part.chatId, part.messageId, captionFor(file, i));
          await sleep(1200);
        }
      }
      const now = (await getMeta<string[]>(META.captionEdits)) ?? [];
      await setMeta(
        META.captionEdits,
        now.filter((x) => x !== id),
      );
    }
  } catch (error) {
    console.error("Caption sync paused:", error);
  } finally {
    syncing = false;
  }
}

async function editWithWait(chatId: number, messageId: number, caption: string) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await telegram().editCaption(chatId, messageId, caption);
      return;
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      const wait = /FLOOD_(?:PREMIUM_)?WAIT_(\d+)/.exec(text)?.[1];
      if (wait && attempt < 5) {
        await sleep(Number(wait) * 1000 + 500);
        continue;
      }
      // A message that is gone has nothing to rename.
      if (/MESSAGE_ID_INVALID|MESSAGE_EDIT_TIME_EXPIRED|not found/i.test(text)) return;
      throw error;
    }
  }
}
