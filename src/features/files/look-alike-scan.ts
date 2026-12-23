"use client";

import { getMeta, libraryDb, META, setMeta, type FileEntry } from "@/features/library";
import { differenceHash, LOOK_H, LOOK_W, lookAlikeGroups, toGrey, type Look } from "@/lib/look-alike";
import { thumbnailBlob } from "./file-io";

/**
 * Finding photos that look alike (src/lib/look-alike.ts) from their small
 * Telegram thumbnails, on this device. Each photo's hash is kept in the
 * `looks` table, so the next look only does the new ones. Nothing leaves the device.
 */

async function hashOf(blob: Blob): Promise<string | null> {
  try {
    const bitmap = await createImageBitmap(blob, {
      resizeWidth: LOOK_W,
      resizeHeight: LOOK_H,
      resizeQuality: "medium",
    });
    const canvas = new OffscreenCanvas(LOOK_W, LOOK_H);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return differenceHash(toGrey(ctx.getImageData(0, 0, LOOK_W, LOOK_H).data));
  } catch {
    return null;
  }
}

export interface LookProgress {
  done: number;
  total: number;
}

/** Makes the hashes still missing. Photos without a thumbnail are left out. */
export async function scanLooks(
  photos: readonly FileEntry[],
  onProgress: (progress: LookProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  const db = libraryDb();
  // An earlier version also wrote down "no picture" when Telegram couldn't be reached: look at those once more.
  if (!(await getMeta<boolean>(META.looksAgain))) {
    await db.looks.filter((l) => !l.hash).delete();
    await setMeta(META.looksAgain, true);
  }
  const known = new Set(await db.looks.toCollection().primaryKeys());
  const todo = photos.filter((f) => !known.has(f.id));
  let done = photos.length - todo.length;
  onProgress({ done, total: photos.length });
  let batch: { fileId: string; hash: string; at: number }[] = [];
  const flush = async () => {
    if (batch.length) await db.looks.bulkPut(batch);
    batch = [];
  };
  // A few at a time: thumbnails not on this device yet come from Telegram.
  const workers = Array.from({ length: 4 }, async () => {
    while (todo.length) {
      signal?.throwIfAborted();
      const photo = todo.shift();
      if (!photo) break;
      const blob = await thumbnailBlob(photo).then(
        (b) => b,
        () => undefined,
      );
      done += 1;
      // Not reached (offline): tried again next time. An empty hash remembers it has no picture to compare.
      if (blob !== undefined) {
        const hash = blob ? await hashOf(blob) : null;
        batch.push({ fileId: photo.id, hash: hash ?? "", at: Date.now() });
      }
      if (batch.length >= 50) await flush();
      if (done % 10 === 0) onProgress({ done, total: photos.length });
    }
  });
  try {
    await Promise.all(workers);
  } finally {
    await flush();
  }
  onProgress({ done, total: photos.length });
}

/** Groups of photos that look alike, biggest group first; within one, the best copy first. */
export async function lookAlikes(photos: readonly FileEntry[]): Promise<FileEntry[][]> {
  const byId = new Map(photos.map((f) => [f.id, f]));
  const rows = await libraryDb()
    .looks.where("fileId")
    .anyOf([...byId.keys()])
    .toArray();
  const looks: Look[] = rows.flatMap((r) => {
    const f = byId.get(r.fileId);
    if (!f || !r.hash) return [];
    return [{ id: f.id, hash: r.hash, ...(f.width && f.height ? { ratio: f.width / f.height } : {}) }];
  });
  const pixels = (f: FileEntry) => (f.width ?? 0) * (f.height ?? 0);
  return lookAlikeGroups(looks)
    .map((ids) =>
      ids
        .flatMap((id) => byId.get(id) ?? [])
        .sort((a, b) => pixels(b) - pixels(a) || b.size - a.size || a.uploadedAt - b.uploadedAt),
    )
    .sort((a, b) => b.length - a.length || (b[0]?.date ?? 0) - (a[0]?.date ?? 0));
}
