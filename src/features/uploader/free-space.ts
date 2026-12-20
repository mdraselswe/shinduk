import { diskPathOf, libraryDb, lostOnTelegram, type FileEntry } from "@/features/library";
import { askToChange } from "@/infrastructure/native";
import { folderFinder, splitPath } from "@/lib/folder-finder";
import { hashOffThread } from "./media-worker-client";
import { folderHandle } from "./sources";

/**
 * "Free up space": finds files in a folder source whose exact contents are in
 * the library and still on Telegram, then deletes only those, only after the
 * person confirms (docs/01-product-spec.md: Shinduk never deletes on its own).
 */

export interface FreeableFile {
  path: string;
  size: number;
  modifiedAt: number;
  fileId: string;
}

export interface FreeOptions {
  /** Only files from before this (ms epoch). */
  olderThan: number | null;
  keepFavorites: boolean;
  /** Keeps what is in an album. */
  keepAlbums: boolean;
}

/** Backed-up files of a source that still exist unchanged on this device. Throws when Telegram can't be asked. */
export async function findFreeable(
  sourceId: string,
  { olderThan, keepFavorites, keepAlbums }: FreeOptions,
  options: { onProgress?: (checked: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<FreeableFile[]> {
  const db = libraryDb();
  const { signal } = options;
  const root = await folderHandle(sourceId);
  if (!root) return [];
  const inAlbums = new Set(keepAlbums ? (await db.albumItems.toArray()).map((item) => item.fileId) : []);
  const entries = await db.files.where("sourceId").equals(sourceId).toArray();
  const candidates = entries.filter(
    (f) =>
      !f.trashedAt &&
      !f.vault &&
      f.parts.length > 0 &&
      Boolean(f.hash) &&
      (olderThan === null || f.date < olderThan) &&
      !(keepFavorites && f.favorite) &&
      !inAlbums.has(f.id),
  );
  const folderAt = folderFinder(root);
  const same: { entry: FileEntry; file: FreeableFile }[] = [];
  let checked = 0;
  for (const entry of candidates) {
    signal?.throwIfAborted();
    checked += 1;
    options.onProgress?.(checked, candidates.length);
    try {
      // Where it is on the disk: a file moved in Shinduk keeps that in originPath.
      const path = diskPathOf(entry);
      const [folder, name] = splitPath(path);
      const file = await (await (await folderAt(folder)).getFileHandle(name)).getFile();
      if (file.size !== entry.size) continue;
      // Re-hash: only delete what is byte-for-byte in the library.
      if ((await hashOffThread(file, signal ? { signal } : {})) !== entry.hash) continue;
      same.push({
        entry,
        file: { path, size: entry.size, modifiedAt: file.lastModified, fileId: entry.id },
      });
    } catch {
      // Missing or unreadable: nothing to free.
    }
  }
  signal?.throwIfAborted();
  // This copy may be the last one: the one on Telegram must be there now, not just in the list.
  const lost = await lostOnTelegram(same.map(({ entry }) => entry));
  return same.filter(({ entry }) => !lost.has(entry.id)).map(({ file }) => file);
}

export async function deleteLocalFiles(
  sourceId: string,
  files: readonly FreeableFile[],
): Promise<{ count: number; bytes: number }> {
  const root = await folderHandle(sourceId);
  if (!root) return { count: 0, bytes: 0 };
  if (!(await askToChange(root, "delete"))) throw new Error("permission");
  const folderAt = folderFinder(root);
  let count = 0;
  let bytes = 0;
  for (const f of files) {
    try {
      const [path, name] = splitPath(f.path);
      const folder = await folderAt(path);
      const file = await (await folder.getFileHandle(name)).getFile();
      if (file.size !== f.size || file.lastModified !== f.modifiedAt) continue;
      await folder.removeEntry(name);
      count += 1;
      bytes += f.size;
    } catch {
      // Skip files that changed or vanished since the check.
    }
  }
  return { count, bytes };
}
