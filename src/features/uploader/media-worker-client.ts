import { AndroidFile } from "@/infrastructure/native";
import { fullHash } from "./hashing";
import { isHeic } from "./heic";
import { imageInfo } from "./image-thumb";
import type { MediaInfo } from "./media-info";
import type { MediaRequest, MediaResponse } from "./media.worker";

/**
 * Talks to the media worker; falls back to the page when workers can't start.
 * A worker can also die without a word (a phone runs out of memory on a big
 * photo): a job that hears nothing for its time limit stops the worker for the
 * rest of the session, and every waiting job runs on the page instead.
 *
 * A worker keeps every photo it was given, and the canvases it drew, until its
 * own memory is cleaned up, which with so little work of its own hardly ever
 * happens: a night of uploads left hundreds of megabytes held. So it is replaced now and then.
 */

/**
 * A hash reports every 8 MiB, or says the file is unreadable after two reads
 * of READ_LIMIT_MS; a thumbnail answers once. Longer than this means the worker is gone.
 */
export const HASH_SILENCE_MS = 50_000;
export const THUMB_LIMIT_MS = 20_000;
/** A HEIC photo is decoded by a program inside the worker, one after the other. */
export const HEIC_LIMIT_MS = 90_000;

/** A worker that was given this many photos, or this many bytes of them, makes room for a new one. */
export const PHOTOS_PER_WORKER = 40;
export const BYTES_PER_WORKER = 100 * 1024 * 1024;

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onProgress?: (done: number) => void;
};

interface Crew {
  worker: Worker;
  pending: Map<number, Pending>;
  photos: number;
  bytes: number;
}

/** The worker new jobs go to; null when workers don't work here, undefined before the first job. */
let current: Crew | null | undefined;
/** Replaced workers that still have a job to finish. */
const leaving = new Set<Crew>();
let nextId = 1;

function getCrew(): Crew | null {
  if (current !== undefined) return current;
  if (typeof Worker === "undefined") return (current = null);
  try {
    const worker = new Worker(new URL("./media.worker.ts", import.meta.url), {
      type: "module",
      name: "shinduk-media",
    });
    const crew: Crew = { worker, pending: new Map(), photos: 0, bytes: 0 };
    worker.addEventListener("message", (event: MessageEvent<MediaResponse>) => {
      const message = event.data;
      const job = crew.pending.get(message.id);
      if (!job) return;
      if (message.type === "progress") return job.onProgress?.(message.done);
      finish(crew, message.id);
      if (message.type === "result") job.resolve(message.value);
      else job.reject(new Error(message.message));
    });
    // A worker that can't load: every waiting job (and later ones) runs on the page instead.
    worker.addEventListener("error", giveUp);
    current = crew;
  } catch {
    current = null;
  }
  return current;
}

/** A job is over: a replaced worker closes with its last one, which frees all it held. */
function finish(crew: Crew, id: number) {
  crew.pending.delete(id);
  if (crew.pending.size === 0 && leaving.delete(crew)) crew.worker.terminate();
}

/** Counts a photo; a worker that has had enough gets no more jobs. */
function countPhoto(crew: Crew, size: number) {
  crew.photos += 1;
  crew.bytes += size;
  if (crew.photos < PHOTOS_PER_WORKER && crew.bytes < BYTES_PER_WORKER) return;
  leaving.add(crew);
  if (current === crew) current = undefined;
}

function giveUp() {
  for (const crew of [...leaving, ...(current ? [current] : [])]) {
    for (const job of crew.pending.values()) job.reject(new Error("worker-failed"));
    crew.pending.clear();
    crew.worker.terminate();
  }
  leaving.clear();
  current = null;
}

type Job = MediaRequest extends infer R
  ? R extends { type: "hash" | "thumb" }
    ? Omit<R, "id">
    : never
  : never;

function ask<T>(
  request: Job,
  silenceMs: number,
  options: { signal?: AbortSignal; onProgress?: (done: number) => void } = {},
): Promise<T> | null {
  const crew = getCrew();
  if (!crew) return null;
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const listen = () => {
      clearTimeout(timer);
      timer = setTimeout(giveUp, silenceMs);
    };
    listen();
    const onAbort = () => {
      clearTimeout(timer);
      crew.worker.postMessage({ id, type: "abort" } satisfies MediaRequest);
      finish(crew, id);
      reject(
        options.signal?.reason instanceof Error
          ? options.signal.reason
          : new DOMException("Aborted", "AbortError"),
      );
    };
    if (options.signal?.aborted) return onAbort();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    crew.pending.set(id, {
      resolve: (value) => {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        resolve(value as T);
      },
      reject: (error) => {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        reject(error);
      },
      onProgress: (done) => {
        listen();
        options.onProgress?.(done);
      },
    });
    crew.worker.postMessage({ id, ...request } satisfies MediaRequest);
    if (request.type === "thumb") countPhoto(crew, request.file.size);
  });
}

/** Full SHA-256 of a file, in the media worker when it can. */
export async function hashOffThread(
  file: Blob,
  options: { signal?: AbortSignal; onProgress?: (done: number) => void } = {},
): Promise<string> {
  // A file in the Android app can't travel to a worker, and the phone does this faster itself.
  if (file instanceof AndroidFile) return file.hash();
  const job = ask<string>({ type: "hash", file }, HASH_SILENCE_MS, options);
  if (!job) return fullHash(file, options);
  try {
    return await job;
  } catch (error) {
    if (error instanceof Error && error.message === "worker-failed") return fullHash(file, options);
    throw error;
  }
}

/** A phone has too little memory for it (and an iPhone reads HEIC by itself). */
const mayDecodeHeic = () => typeof matchMedia === "function" && !matchMedia("(pointer: coarse)").matches;

/** Size, thumbnail and tint of a photo, in the media worker when it can. */
export async function imageInfoOffThread(file: Blob, light = 0): Promise<Omit<MediaInfo, "takenAt">> {
  const heic = mayDecodeHeic() && (await isHeic(file).catch(() => false));
  const job = ask<Omit<MediaInfo, "takenAt">>(
    { type: "thumb", file, heic, light },
    heic ? HEIC_LIMIT_MS : THUMB_LIMIT_MS,
  );
  if (!job) return imageInfo(file, false, light);
  try {
    return await job;
  } catch {
    return imageInfo(file);
  }
}

/** For tests: forget the worker so the next job starts a new one. */
export function resetMediaWorker() {
  giveUp();
  current = undefined;
}
