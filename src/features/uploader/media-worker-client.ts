import { fullHash } from "./hashing";
import { imageInfo } from "./image-thumb";
import type { MediaInfo } from "./media-info";
import type { MediaRequest, MediaResponse } from "./media.worker";

/** Talks to the media worker; falls back to the page when workers can't start. */

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onProgress?: (done: number) => void;
};

let worker: Worker | null | undefined;
let nextId = 1;
const pending = new Map<number, Pending>();

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  if (typeof Worker === "undefined") return (worker = null);
  try {
    worker = new Worker(new URL("./media.worker.ts", import.meta.url), {
      type: "module",
      name: "shinduk-media",
    });
    worker.addEventListener("message", (event: MessageEvent<MediaResponse>) => {
      const message = event.data;
      const job = pending.get(message.id);
      if (!job) return;
      if (message.type === "progress") return job.onProgress?.(message.done);
      pending.delete(message.id);
      if (message.type === "result") job.resolve(message.value);
      else job.reject(new Error(message.message));
    });
    worker.addEventListener("error", () => {
      // A worker that can't load: every waiting job (and later ones) runs on the page instead.
      for (const job of pending.values()) job.reject(new Error("worker-failed"));
      pending.clear();
      worker?.terminate();
      worker = null;
    });
  } catch {
    worker = null;
  }
  return worker;
}

function ask<T>(
  request: Omit<Extract<MediaRequest, { type: "hash" | "thumb" }>, "id">,
  options: { signal?: AbortSignal; onProgress?: (done: number) => void } = {},
): Promise<T> | null {
  const w = getWorker();
  if (!w) return null;
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      pending.delete(id);
      w.postMessage({ id, type: "abort" } satisfies MediaRequest);
      reject(
        options.signal?.reason instanceof Error
          ? options.signal.reason
          : new DOMException("Aborted", "AbortError"),
      );
    };
    if (options.signal?.aborted) return onAbort();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    pending.set(id, {
      resolve: (value) => {
        options.signal?.removeEventListener("abort", onAbort);
        resolve(value as T);
      },
      reject: (error) => {
        options.signal?.removeEventListener("abort", onAbort);
        reject(error);
      },
      ...(options.onProgress ? { onProgress: options.onProgress } : {}),
    });
    w.postMessage({ id, ...request } satisfies MediaRequest);
  });
}

/** Full SHA-256 of a file, in the media worker when it can. */
export async function hashOffThread(
  file: Blob,
  options: { signal?: AbortSignal; onProgress?: (done: number) => void } = {},
): Promise<string> {
  const job = ask<string>({ type: "hash", file }, options);
  if (!job) return fullHash(file, options);
  try {
    return await job;
  } catch (error) {
    if (error instanceof Error && error.message === "worker-failed") return fullHash(file, options);
    throw error;
  }
}

/** Size, thumbnail and tint of a photo, in the media worker when it can. */
export async function imageInfoOffThread(file: Blob): Promise<Omit<MediaInfo, "takenAt">> {
  const job = ask<Omit<MediaInfo, "takenAt">>({ type: "thumb", file });
  if (!job) return imageInfo(file);
  try {
    return await job;
  } catch {
    return imageInfo(file);
  }
}
