import type { UploadCheckpoint } from "./types";

/**
 * Uploads a big file in Telegram's numbered parts and remembers how far it
 * got, so an upload cut by a lost connection or a closed app carries on from
 * there (mtcute's own upload always starts again). Telegram keeps the parts of
 * an unfinished file for "several minutes to several hours"; after that the
 * send fails with FILE_PART_X_MISSING (UploadExpiredError).
 */

/** Telegram wants the "big file" calls from 10 MiB up; smaller files are quick to send again. */
export const RESUMABLE_FROM = 10 * 1024 * 1024;
/** An unfinished upload older than this is started again: its first parts are probably gone. */
export const CHECKPOINT_LIFE_MS = 6 * 60 * 60_000;

/** Telegram allows 4000 parts (8000 with Premium) of at most 512 KiB; small parts lose less when cut. Pure. */
export function uploadPartSize(size: number): number {
  const KiB = 1024;
  if (size <= 250 * KiB * KiB) return 128 * KiB;
  if (size <= 750 * KiB * KiB) return 256 * KiB;
  return 512 * KiB;
}

/** A half-sent upload that is so old that it starts again: only smaller pieces will ever get through. Pure. */
export const checkpointLapsed = (checkpoint: UploadCheckpoint, now = Date.now()): boolean =>
  now - checkpoint.at >= CHECKPOINT_LIFE_MS;

/** Whether a kept checkpoint still fits this file. Pure, for tests. */
export function usableCheckpoint(
  checkpoint: UploadCheckpoint | null | undefined,
  size: number,
  now = Date.now(),
): UploadCheckpoint | null {
  if (!checkpoint) return null;
  if (checkpoint.size !== size || checkpoint.partSize !== uploadPartSize(size)) return null;
  const age = now - checkpoint.at;
  return age >= 0 && age < CHECKPOINT_LIFE_MS ? checkpoint : null;
}

export interface ResumableUpload {
  file: Blob;
  /** A 64-bit id as text, made by the caller for a new upload. */
  newFileId: () => string;
  from: UploadCheckpoint | null;
  /** Sends one part; rejects when it can't be sent. */
  sendPart: (part: { fileId: string; index: number; total: number; bytes: Uint8Array }) => Promise<void>;
  /** Parts on their way at once. */
  parallel: number;
  onCheckpoint: (checkpoint: UploadCheckpoint) => void;
  /** Gets every part read, in order and before it is sent. */
  onRead?: ((start: number, bytes: Uint8Array) => void) | undefined;
  onProgress?: (sent: number, total: number) => void;
  signal?: AbortSignal;
}

/** Sends every part that isn't there yet; returns the upload's id and part count. */
export async function uploadResumable(options: ResumableUpload): Promise<{ fileId: string; parts: number }> {
  const { file, signal } = options;
  const partSize = uploadPartSize(file.size);
  const total = Math.ceil(file.size / partSize);
  const from = usableCheckpoint(options.from, file.size);
  const fileId = from?.fileId ?? options.newFileId();
  const startedAt = from?.at ?? Date.now();

  // Parts finish out of order; only the unbroken run from the start is remembered.
  let sentThrough = from?.sentThrough ?? 0;
  const ahead = new Set<number>();
  let next = sentThrough;
  let sentBytes = Math.min(file.size, sentThrough * partSize);
  options.onProgress?.(sentBytes, file.size);

  // One read at a time, in order; sending is what takes long and runs side by side.
  let reading: Promise<unknown> = Promise.resolve();
  const read = (start: number, end: number): Promise<Uint8Array> => {
    const mine = reading.then(async () => {
      const bytes = new Uint8Array(await file.slice(start, end).arrayBuffer());
      if (bytes.byteLength !== end - start) throw new Error("file-changed");
      signal?.throwIfAborted();
      options.onRead?.(start, bytes);
      return bytes;
    });
    reading = mine;
    return mine;
  };

  let failed = false;
  const lane = async () => {
    while (next < total && !failed) {
      signal?.throwIfAborted();
      const index = next;
      next += 1;
      const start = index * partSize;
      const end = Math.min(file.size, start + partSize);
      try {
        await options.sendPart({ fileId, index, total, bytes: await read(start, end) });
      } catch (error) {
        failed = true;
        throw error;
      }
      signal?.throwIfAborted();
      ahead.add(index);
      while (ahead.delete(sentThrough)) sentThrough += 1;
      sentBytes += end - start;
      options.onCheckpoint({ fileId, partSize, size: file.size, sentThrough, at: startedAt });
      options.onProgress?.(sentBytes, file.size);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(options.parallel, total)) }, lane));
  signal?.throwIfAborted();
  return { fileId, parts: total };
}

/** Telegram no longer has (all of) the parts of an unfinished upload. Pure, for tests. */
export function isExpiredUpload(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /FILE_PART_(?:\d+|X|%d)_MISSING|FILE_PARTS?_(?:INVALID|MISSING)|FILE_ID_INVALID|FILE_PART_SIZE_CHANGED/.test(
    text,
  );
}
