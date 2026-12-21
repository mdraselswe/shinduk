import { libraryDb } from "./db";
import { baseName, joinPath, parentPath, uniqueName } from "./paths";
import type { FileEntry } from "./types";

/**
 * A PC folder's files can be moved in Shinduk (ADR 0010) while they stay put
 * on the disk. `originPath` keeps the disk path; these helpers match the disk
 * by it, so a rescan or an upload never mistakes a moved file for a new one.
 */

/** How a folder remembers a file moved into the vault (Source.vaulted): a hash, not the name. */
export async function vaultedKey(path: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`vaulted:${path}`));
  return [...new Uint8Array(digest).slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Where the file is on the PC. */
export const diskPathOf = (file: Pick<FileEntry, "path" | "originPath">): string =>
  file.originPath ?? file.path;

/** The (not trashed) file of a PC folder source that is at `path` on the disk. */
export async function fileAtDiskPath(sourceId: string, path: string): Promise<FileEntry | undefined> {
  const db = libraryDb();
  const moved = await db.files
    .where("[sourceId+originPath]")
    .equals([sourceId, path])
    .filter((f) => !f.trashedAt)
    .first();
  if (moved) return moved;
  return db.files
    .where("[sourceId+path]")
    .equals([sourceId, path])
    .filter((f) => !f.trashedAt && f.originPath === undefined)
    .first();
}

/**
 * Where a file just read from the disk at `path` goes in the index. A new
 * version of a moved file stays where it was moved to; a new file whose path
 * a moved file took gets " (2)" and remembers its disk path.
 */
export async function placeDiskFile(
  sourceId: string,
  path: string,
  replacing: Pick<FileEntry, "path" | "originPath"> | undefined,
): Promise<{ path: string; originPath?: string }> {
  if (replacing)
    return replacing.originPath ? { path: replacing.path, originPath: replacing.originPath } : { path };
  const db = libraryDb();
  // Nearly always its place is free: one lookup, not a walk through the whole folder for each new file.
  const there = await db.files.where("[sourceId+path]").equals([sourceId, path]).toArray();
  if (there.every((f) => f.trashedAt)) return { path };
  const dir = parentPath(path);
  const taken = new Set<string>();
  for (const f of await db.files.where("sourceId").equals(sourceId).toArray())
    if (!f.trashedAt && parentPath(f.path) === dir) taken.add(baseName(f.path));
  return { path: joinPath(dir, uniqueName(baseName(path), taken)), originPath: path };
}
