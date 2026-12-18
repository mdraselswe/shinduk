"use client";

import {
  baseName,
  diskPathOf,
  joinPath,
  libraryDb,
  markDirty,
  parentPath,
  uniqueName,
  type FileEntry,
  type Source,
} from "@/features/library";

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
      // changedAt: other devices take the newer folder when they merge this backup.
      const patch: Partial<FileEntry> = { path: m.to, name: baseName(m.to), changedAt: now };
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
