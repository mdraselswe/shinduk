"use client";

import { openZipEntry, readZipEntries, safeZipPath, type ZipEntry } from "@/lib/zip";
import { isMediaFile } from "./sources";

/**
 * Unpacks Google Takeout .zip parts into a folder on this computer (docs/adr/0013),
 * so the folder import does the rest. Only photos, videos and Google's JSON files
 * are written. A file already there with the same size is left alone, so running
 * it again after a stop carries on where it was.
 */

export const TAKEOUT_FOLDER = "Google Photos (Takeout)";

export interface UnzipProgress {
  /** Bytes unpacked so far, of `total`. */
  done: number;
  total: number;
  /** Which part is being read, counted from 1. */
  part: number;
  parts: number;
}

export interface UnzipResult {
  written: number;
  /** Already there from an earlier run. */
  kept: number;
  /** Not a photo, video or JSON file, or packed in a way this can't read. */
  leftOut: number;
}

type Writable = WritableStream<Uint8Array> & { abort(reason?: unknown): Promise<void> };
type WritableHandle = FileSystemFileHandle & { createWritable(): Promise<Writable> };

const wanted = (path: string) => isMediaFile(path) || path.toLowerCase().endsWith(".json");

async function folderFor(
  root: FileSystemDirectoryHandle,
  path: string,
  cache: Map<string, FileSystemDirectoryHandle>,
): Promise<FileSystemDirectoryHandle> {
  const parts = path.split("/").slice(0, -1);
  let dir = root;
  let key = "";
  for (const part of parts) {
    key = key ? `${key}/${part}` : part;
    const known = cache.get(key);
    if (known) {
      dir = known;
      continue;
    }
    dir = await dir.getDirectoryHandle(part, { create: true });
    cache.set(key, dir);
  }
  return dir;
}

async function sizeThere(dir: FileSystemDirectoryHandle, name: string): Promise<number | null> {
  try {
    return (await (await dir.getFileHandle(name)).getFile()).size;
  } catch {
    return null;
  }
}

export async function unzipTakeout(
  zips: readonly File[],
  into: FileSystemDirectoryHandle,
  onProgress: (progress: UnzipProgress) => void,
  signal?: AbortSignal,
): Promise<UnzipResult> {
  const lists: { zip: File; entries: ZipEntry[] }[] = [];
  for (const zip of zips) lists.push({ zip, entries: await readZipEntries(zip) });

  const result: UnzipResult = { written: 0, kept: 0, leftOut: 0 };
  const total = lists.reduce(
    (sum, { entries }) =>
      sum + entries.reduce((s, e) => s + (!e.directory && wanted(e.path) ? e.size : 0), 0),
    0,
  );
  let done = 0;
  let reported = 0;
  const report = (part: number, force = false) => {
    const now = performance.now();
    if (!force && now - reported < 250) return;
    reported = now;
    onProgress({ done, total, part, parts: lists.length });
  };
  const folders = new Map<string, FileSystemDirectoryHandle>();

  for (const [index, { zip, entries }] of lists.entries()) {
    const part = index + 1;
    report(part, true);
    for (const entry of entries) {
      signal?.throwIfAborted();
      if (entry.directory) continue;
      const path = safeZipPath(entry.path);
      if (!path || !wanted(path) || !entry.supported) {
        result.leftOut += 1;
        continue;
      }
      const dir = await folderFor(into, path, folders);
      const name = path.slice(path.lastIndexOf("/") + 1);
      if ((await sizeThere(dir, name)) === entry.size) {
        result.kept += 1;
        done += entry.size;
        report(part);
        continue;
      }
      const handle = (await dir.getFileHandle(name, { create: true })) as WritableHandle;
      const writable = await handle.createWritable();
      const counted = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          done += chunk.byteLength;
          report(part);
          controller.enqueue(chunk);
        },
      });
      try {
        await (await openZipEntry(zip, entry)).pipeThrough(counted).pipeTo(writable, { signal });
      } catch (error) {
        await writable.abort(error).catch(() => undefined);
        // A half-written file would look like a finished one with the wrong size: take it away.
        await dir.removeEntry(name).catch(() => undefined);
        throw error;
      }
      result.written += 1;
    }
  }
  report(lists.length, true);
  return result;
}

/** The folder the parts are unpacked into, made inside the one the person chose. */
export async function takeoutFolderIn(parent: FileSystemDirectoryHandle): Promise<FileSystemDirectoryHandle> {
  if (parent.name === TAKEOUT_FOLDER) return parent;
  return parent.getDirectoryHandle(TAKEOUT_FOLDER, { create: true });
}
