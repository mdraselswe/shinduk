import type { FileEntry } from "@/features/library";
import { hashOffThread, runningHash } from "@/features/uploader";
import { folderFinder, splitPath } from "@/lib/folder-finder";
import { fileStream } from "./file-io";

/**
 * Puts files from Shinduk back on the disk, folders and all. Nothing on the
 * disk is ever overwritten: a file that is there already with the same
 * content is left alone (so a restore that was cut off carries on when it is
 * started again), and one with other content keeps its name while the restored
 * one gets a number.
 */

export interface RestoreItem {
  entry: FileEntry;
  /** Where it goes inside the chosen folder. */
  path: string;
}

export interface RestoreResult {
  written: number;
  /** There already, with the same content. */
  same: number;
  /** Written next to a different file of the same name. */
  renamed: number;
  failed: string[];
}

/** A name every system takes: Windows refuses some signs, and a dot or space at the end. Pure, for tests. */
export function safeName(name: string): string {
  const clean = name.replace(/[<>:"|?*\\/\u0000-\u001f]/g, "_").replace(/[. ]+$/, "");
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? `_${clean}` : clean || "_";
}

/** "a.jpg", 2 → "a (2).jpg" */
export function numbered(name: string, n: number): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (${String(n)})${name.slice(dot)}` : `${name} (${String(n)})`;
}

const isMissing = (error: unknown) => error instanceof DOMException && error.name === "NotFoundError";

async function existing(dir: FileSystemDirectoryHandle, name: string): Promise<File | "folder" | null> {
  try {
    return await (await dir.getFileHandle(name)).getFile();
  } catch (error) {
    if (isMissing(error)) return null;
    if (error instanceof DOMException && error.name === "TypeMismatchError") return "folder";
    throw error;
  }
}

/** The hash of a vault file, which is kept nowhere: read from the file itself, as it comes out of the vault. */
async function vaultHash(entry: FileEntry, signal?: AbortSignal): Promise<string | null> {
  const hasher = await runningHash();
  let at = 0;
  const reader = fileStream(entry, signal ? { signal } : {}).getReader();
  for (;;) {
    signal?.throwIfAborted();
    const { done, value } = await reader.read();
    if (done) break;
    hasher?.add(at, value);
    at += value.byteLength;
  }
  return hasher && at === entry.size ? hasher.end(at) : null;
}

async function sameContent(file: File, entry: FileEntry, signal?: AbortSignal): Promise<boolean> {
  if (file.size !== entry.size) return false;
  if (entry.vault) {
    const wanted = await vaultHash(entry, signal);
    return wanted !== null && (await hashOffThread(file, signal ? { signal } : {})) === wanted;
  }
  // Rebuilt from captions without a hash: the size is all there is to go by, and that is not enough.
  return entry.hash !== null && (await hashOffThread(file, signal ? { signal } : {})) === entry.hash;
}

async function write(
  dir: FileSystemDirectoryHandle,
  name: string,
  entry: FileEntry,
  onBytes: (count: number) => void,
  signal?: AbortSignal,
) {
  const hasher = entry.hash ? await runningHash() : null;
  const handle = await dir.getFileHandle(name, { create: true });
  const out = await handle.createWritable();
  let at = 0;
  try {
    const reader = fileStream(entry, signal ? { signal } : {}).getReader();
    for (;;) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      hasher?.add(at, value);
      at += value.byteLength;
      await out.write(value as Uint8Array<ArrayBuffer>);
      onBytes(value.byteLength);
    }
    // What came back must be what was sent, byte for byte.
    if (at !== entry.size || (hasher && hasher.end(at) !== entry.hash)) throw new Error("damaged");
    await out.close();
  } catch (error) {
    await out.abort().catch(() => undefined);
    // The browser made an empty file to write to.
    await dir.removeEntry(name).catch(() => undefined);
    throw error;
  }
}

export async function restoreFiles(
  root: FileSystemDirectoryHandle,
  items: readonly RestoreItem[],
  options: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<RestoreResult> {
  const { signal } = options;
  const total = items.reduce((n, { entry }) => n + entry.size, 0);
  const result: RestoreResult = { written: 0, same: 0, renamed: 0, failed: [] };
  const folderAt = folderFinder(root, { create: true });

  let finished = 0;
  for (const { entry, path } of items) {
    signal?.throwIfAborted();
    let moved = 0;
    const report = () => options.onProgress?.(finished + moved, total);
    try {
      const [folder, wanted] = splitPath(path.split("/").filter(Boolean).map(safeName).join("/"));
      const dir = await folderAt(folder);
      let name = wanted;
      let there = await existing(dir, name);
      // An empty file is what is left when the computer went off in the middle of a restore.
      const usable = () => there === null || (there !== "folder" && there.size === 0 && entry.size > 0);
      let same = false;
      for (let n = 2; !usable(); n += 1) {
        same = there instanceof File && (await sameContent(there, entry, signal));
        if (same) break;
        name = numbered(wanted, n);
        there = await existing(dir, name);
      }
      if (same) result.same += 1;
      else {
        await write(
          dir,
          name,
          entry,
          (count) => {
            moved += count;
            report();
          },
          signal,
        );
        result.written += 1;
        if (name !== wanted) result.renamed += 1;
      }
    } catch (error) {
      signal?.throwIfAborted();
      // No room left, or no more access: the next file would fail the same way.
      if (error instanceof DOMException && ["QuotaExceededError", "NotAllowedError"].includes(error.name))
        throw error;
      console.warn("Could not restore:", path, error);
      result.failed.push(path);
    }
    finished += entry.size;
    moved = 0;
    report();
  }
  return result;
}
