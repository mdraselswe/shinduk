import { diskPathOf, libraryDb, type FileEntry } from "@/features/library";
import { desktopShell } from "@/infrastructure/native";
import { fullHash } from "./hashing";

/**
 * "Free up space": finds files in a folder source whose exact contents are in
 * the library, then deletes only those, only after the person confirms
 * (docs/01-product-spec.md: Shinduk never deletes on its own).
 */

export interface FreeableFile {
  path: string;
  size: number;
  modifiedAt: number;
  fileId: string;
}

type WritableDir = FileSystemDirectoryHandle & {
  queryPermission?: (d: { mode: "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (d: { mode: "readwrite" }) => Promise<PermissionState>;
};

async function locate(root: FileSystemDirectoryHandle, path: string) {
  const segments = path.split("/").filter(Boolean);
  const name = segments.pop();
  if (!name) return null;
  let dir = root;
  for (const s of segments) dir = await dir.getDirectoryHandle(s);
  return { dir, name, file: await (await dir.getFileHandle(name)).getFile() };
}

/** Backed-up files of a source that still exist unchanged on disk, older than `olderThan` (ms epoch). */
export async function findFreeable(
  sourceId: string,
  olderThan: number | null,
  onProgress?: (checked: number, total: number) => void,
): Promise<FreeableFile[]> {
  const db = libraryDb();
  const row = await db.handles.get(sourceId);
  if (!row) return [];
  const entries: FileEntry[] = await db.files.where("sourceId").equals(sourceId).toArray();
  const candidates = entries.filter(
    (f) =>
      !f.trashedAt &&
      !f.vault &&
      f.parts.length > 0 &&
      Boolean(f.hash) &&
      (olderThan === null || f.date < olderThan),
  );
  const out: FreeableFile[] = [];
  let checked = 0;
  for (const entry of candidates) {
    checked += 1;
    onProgress?.(checked, candidates.length);
    try {
      // Where it is on the disk: a file moved in Shinduk keeps that in originPath.
      const path = diskPathOf(entry);
      const found = await locate(row.handle, path);
      if (!found || found.file.size !== entry.size) continue;
      // Re-hash: only delete what is byte-for-byte in the library.
      if ((await fullHash(found.file)) !== entry.hash) continue;
      out.push({ path, size: entry.size, modifiedAt: found.file.lastModified, fileId: entry.id });
    } catch {
      // Missing or unreadable: nothing to free.
    }
  }
  return out;
}

export async function deleteLocalFiles(
  sourceId: string,
  files: readonly FreeableFile[],
): Promise<{ count: number; bytes: number }> {
  const row = await libraryDb().handles.get(sourceId);
  if (!row) return { count: 0, bytes: 0 };
  const root = row.handle as WritableDir;
  // The desktop app asks in its own window; after a yes the folder may be changed for a while.
  const shell = desktopShell();
  if (shell && !(await shell.allowDeleting(root.name))) throw new Error("permission");
  if (root.requestPermission && (await root.queryPermission?.({ mode: "readwrite" })) !== "granted") {
    if ((await root.requestPermission({ mode: "readwrite" })) !== "granted") throw new Error("permission");
  }
  let count = 0;
  let bytes = 0;
  for (const f of files) {
    try {
      const found = await locate(root, f.path);
      if (!found || found.file.size !== f.size || found.file.lastModified !== f.modifiedAt) continue;
      await found.dir.removeEntry(found.name);
      count += 1;
      bytes += f.size;
    } catch {
      // Skip files that changed or vanished since the check.
    }
  }
  return { count, bytes };
}
