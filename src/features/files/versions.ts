"use client";

import {
  baseName,
  extension,
  joinPath,
  libraryDb,
  logActivity,
  markDirty,
  parentPath,
  uniqueName,
  type FileEntry,
} from "@/features/library";
import { deleteForever } from "./library-actions";
import { versionsToDrop } from "./version-rules";

/**
 * Earlier versions of a file (ADR 0013). When a backed-up file changes, the
 * old copy stays, hidden, with `replacedBy` set to the newer one. They are
 * kept for a year and at most ten per file.
 */

/** Newest first. */
export async function earlierVersions(file: Pick<FileEntry, "id">): Promise<FileEntry[]> {
  const db = libraryDb();
  const found: FileEntry[] = [];
  const seen = new Set([file.id]);
  let newer = [file.id];
  while (newer.length > 0 && found.length < 100) {
    const older = (await db.files.where("replacedBy").anyOf(newer).toArray()).filter((f) => !seen.has(f.id));
    for (const f of older) seen.add(f.id);
    found.push(...older);
    newer = older.map((f) => f.id);
  }
  return found.sort((a, b) => (b.trashedAt ?? 0) - (a.trashedAt ?? 0));
}

/** The ids and every earlier version of them: deleting a file for good takes its versions along. */
export async function withEarlierVersions(ids: readonly string[]): Promise<string[]> {
  const all = new Set(ids);
  for (const id of ids) for (const f of await earlierVersions({ id })) all.add(f.id);
  return [...all];
}

const stamp = (at: number) => {
  const d = new Date(at);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${String(d.getFullYear())}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}`;
};

/**
 * Puts an earlier version back beside the file, as a copy with its date in the
 * name. The file itself stays as it is, so a folder that keeps in sync never
 * fights it. Nothing is uploaded: the copy uses the same Telegram messages.
 */
export async function restoreVersion(version: FileEntry, current: FileEntry): Promise<FileEntry> {
  const db = libraryDb();
  const dir = parentPath(current.path);
  const ext = extension(current.name);
  const stem = ext ? current.name.slice(0, -(ext.length + 1)) : current.name;
  const wanted = `${stem} (${stamp(version.modifiedAt)})${ext ? `.${ext}` : ""}`;
  const taken = new Set<string>();
  await db.files
    .where("sourceId")
    .equals(current.sourceId)
    .each((f) => {
      if (!f.trashedAt && parentPath(f.path) === dir) taken.add(baseName(f.path));
    });
  const name = uniqueName(wanted, taken);
  const now = Date.now();
  const copy: FileEntry = {
    ...version,
    id: crypto.randomUUID(),
    path: joinPath(dir, name),
    name,
    uploadedAt: now,
    changedAt: now,
    trashedAt: null,
    favorite: false,
  };
  delete copy.changed;
  delete copy.replacedBy;
  delete copy.originPath;
  await db.transaction("rw", [db.files, db.thumbs], async () => {
    await db.files.add(copy);
    const thumb = await db.thumbs.get(version.id);
    if (thumb) await db.thumbs.put({ ...thumb, fileId: copy.id });
  });
  await logActivity({ kind: "restore", text: "version", count: 1 });
  await markDirty();
  return copy;
}

/** Deletes for good the versions past a year or past the tenth of a file. Returns how many. */
export async function dropOldVersions(now = Date.now()): Promise<number> {
  const old = await libraryDb().files.where("replacedBy").above("").toArray();
  const drop = versionsToDrop(old, now);
  if (drop.length === 0) return 0;
  return (await deleteForever(drop)).deleted;
}
