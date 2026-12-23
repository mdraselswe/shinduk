"use client";

import {
  baseName,
  changedNow,
  diskPathOf,
  extension,
  getMeta,
  isInside,
  joinPath,
  libraryDb,
  markDirty,
  META,
  parentPath,
  setMeta,
  uniqueName,
  type FileEntry,
  type Source,
} from "@/features/library";

import { folderNameProblem, movedPath, syncCaptions } from "./rename-folder";

/**
 * Moving files to another folder of the same backup source (ADR 0010). Only
 * the index changes (`files.path`); the Telegram messages stay as they are.
 */

export interface MovedFile {
  id: string;
  /** Path before the move, for Undo. */
  from: string;
  to: string;
}

/**
 * Where files can be moved. Phone picks and linked chats: yes. The vault: no
 * (its paths are encrypted). A PC folder: yes, and its files keep their
 * disk path in `originPath`, which its scans match by.
 */
export function canMoveIn(source: Pick<Source, "kind"> | undefined): boolean {
  return !!source && source.kind !== "vault";
}

/** The one source all these files share, or null (moves stay inside one source). */
export function sharedSource(entries: readonly Pick<FileEntry, "sourceId" | "vault">[]): string | null {
  const first = entries[0];
  if (!first) return null;
  if (entries.some((f) => f.vault || f.sourceId !== first.sourceId)) return null;
  return first.sourceId;
}

/**
 * New paths for files going into `folder`. A name already used there (by a
 * file that stays, or one moved before it) gets " (2)". Pure, for tests.
 */
export function planMove(
  moving: readonly Pick<FileEntry, "id" | "path">[],
  staying: readonly Pick<FileEntry, "path">[],
  folder: string,
): MovedFile[] {
  const taken = new Map<string, Set<string>>();
  const namesIn = (dir: string) => {
    let set = taken.get(dir);
    if (!set) {
      set = new Set();
      taken.set(dir, set);
    }
    return set;
  };
  for (const f of staying) namesIn(parentPath(f.path)).add(baseName(f.path));
  const plan: MovedFile[] = [];
  for (const f of moving) {
    if (parentPath(f.path) === folder) {
      namesIn(folder).add(baseName(f.path));
      continue;
    }
    const names = namesIn(folder);
    const name = uniqueName(baseName(f.path), names);
    names.add(name);
    plan.push({ id: f.id, from: f.path, to: joinPath(folder, name) });
  }
  return plan;
}

/** Every folder of a source (from its files' paths), with the root "" first. */
export function foldersOf(files: readonly Pick<FileEntry, "path">[]): string[] {
  const all = new Set<string>([""]);
  for (const f of files) {
    let dir = parentPath(f.path);
    while (dir && !all.has(dir)) {
      all.add(dir);
      dir = parentPath(dir);
    }
  }
  return [...all].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/** Moves files (all of one source, none in the vault) into `folder`. Returns what moved, for Undo. */
export async function moveFiles(
  sourceId: string,
  fileIds: readonly string[],
  folder: string,
): Promise<MovedFile[]> {
  const to = joinPath(folder);
  const wanted = new Set(fileIds);
  return writeMoves(sourceId, (all) =>
    planMove(
      all.filter((f) => wanted.has(f.id) && !f.vault),
      all.filter((f) => !wanted.has(f.id) && !f.trashedAt),
      to,
    ),
  );
}

/**
 * New paths for a whole folder going into `to`, with the folders inside it. Into
 * a folder that has one of the same name, the two become one. Pure, for tests.
 */
export function planFolderMove(
  all: readonly Pick<FileEntry, "id" | "path" | "trashedAt" | "vault">[],
  folder: string,
  to: string,
): MovedFile[] {
  const target = joinPath(to, baseName(folder));
  if (!folder || target === folder) return [];
  if (isInside(to, folder)) throw new Error("inside-itself");
  const moving = (f: Pick<FileEntry, "path" | "trashedAt" | "vault">) =>
    !f.trashedAt && !f.vault && f.path !== folder && isInside(f.path, folder);
  const taken = new Set(all.filter((f) => !f.trashedAt && !moving(f)).map((f) => f.path));
  return all.filter(moving).map((f) => {
    const path = movedPath(f.path, folder, target);
    const dir = parentPath(path);
    let name = baseName(path);
    if (taken.has(path)) {
      const names = new Set([...taken].filter((p) => parentPath(p) === dir).map(baseName));
      name = uniqueName(name, names);
    }
    const free = joinPath(dir, name);
    taken.add(free);
    return { id: f.id, from: f.path, to: free };
  });
}

/** Moves a folder with everything in it into `to`. Returns what moved, for Undo. */
export async function moveFolder(sourceId: string, folder: string, to: string): Promise<MovedFile[]> {
  return writeMoves(sourceId, (all) => planFolderMove(all, folder, joinPath(to)));
}

/** A new name for one file; an ending that was left out is put back ("Bill" → "Bill.pdf"). */
export async function renameFile(entry: Pick<FileEntry, "id" | "sourceId">, name: string): Promise<void> {
  const clean = name.trim();
  const problem = folderNameProblem(clean);
  if (problem) throw new Error(problem);
  const moved = await writeMoves(entry.sourceId, (all) => {
    const file = all.find((f) => f.id === entry.id);
    if (!file || file.vault) return [];
    const old = baseName(file.path);
    const dot = old.lastIndexOf(".");
    const full = dot > 0 && !extension(clean) ? clean + old.slice(dot) : clean;
    const to = joinPath(parentPath(file.path), full);
    if (to === file.path) return [];
    if (all.some((f) => f.id !== file.id && !f.trashedAt && f.path === to)) throw new Error("exists");
    return [{ id: file.id, from: file.path, to }];
  });
  if (!moved.length) return;
  // A PC folder's files keep their name on the disk, and in Telegram's caption: a rebuild meets the scan there.
  const source = await libraryDb().sources.get(entry.sourceId);
  if (source?.kind === "folder") return;
  const waiting = (await getMeta<string[]>(META.captionEdits)) ?? [];
  await setMeta(META.captionEdits, [...new Set([...waiting, ...moved.map((m) => m.id)])]);
  void syncCaptions();
}

/** Undo for moveFiles: each file goes back to its old path (numbered if that name was taken since). */
export async function undoMove(sourceId: string, moved: readonly MovedFile[]): Promise<MovedFile[]> {
  const back = new Map(moved.map((m) => [m.id, m]));
  return writeMoves(sourceId, (all) => {
    const staying = all.filter((f) => !back.has(f.id) && !f.trashedAt);
    const names = new Map<string, Set<string>>();
    const namesIn = (dir: string) => {
      const known =
        names.get(dir) ??
        new Set(staying.filter((f) => parentPath(f.path) === dir).map((f) => baseName(f.path)));
      names.set(dir, known);
      return known;
    };
    const plan: MovedFile[] = [];
    for (const f of all) {
      const m = back.get(f.id);
      // Moved again (or renamed) since: that later change stays.
      if (!m || f.path !== m.to) continue;
      const dir = parentPath(m.from);
      const taken = namesIn(dir);
      const name = uniqueName(baseName(m.from), taken);
      taken.add(name);
      plan.push({ id: f.id, from: f.path, to: joinPath(dir, name) });
    }
    return plan;
  });
}

async function writeMoves(sourceId: string, plan: (all: FileEntry[]) => MovedFile[]): Promise<MovedFile[]> {
  const db = libraryDb();
  const moved = await db.transaction("rw", [db.files, db.sources], async () => {
    const source = await db.sources.get(sourceId);
    if (!canMoveIn(source)) throw new Error("not-allowed");
    const all = await db.files.where("sourceId").equals(sourceId).toArray();
    const byId = new Map(all.map((f) => [f.id, f]));
    const result = plan(all);
    const now = Date.now();
    for (const m of result) {
      const f = byId.get(m.id);
      if (!f) continue;
      // Other devices take the newer folder when they merge this backup.
      const patch: Partial<FileEntry> = {
        path: m.to,
        name: baseName(m.to),
        ...changedNow(f, ["place"], now),
      };
      if (source?.kind === "folder") {
        // Still at its old place on the PC: remembered until it is moved back there.
        const disk = diskPathOf(f);
        patch.originPath = m.to === disk ? undefined : disk;
      }
      await db.files.update(m.id, patch);
    }
    return result;
  });
  if (moved.length) await markDirty();
  return moved;
}
