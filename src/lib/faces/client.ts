import type { FacesRequest, FacesResponse, FoundFace } from "./faces.worker";

/**
 * The page's side of the faces worker. Each user of it has its own worker,
 * which holds about 200 MB of graphics memory while open: stop it when done.
 */

/** A photo that takes longer than this (a stuck worker) is given up on. */
const LIMIT_MS = 90_000;

export interface FaceFinder {
  /** `far`: a full-size photo, searched for small faces too. */
  find(image: Blob, options?: { far?: boolean }): Promise<FoundFace[]>;
  stop(reason?: string): void;
  /** When it was last asked for something. */
  readonly usedAt: number;
}

export function faceFinder(name: string): FaceFinder {
  let worker: Worker | null = null;
  let usedAt = 0;
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (faces: FoundFace[]) => void; reject: (error: Error) => void }
  >();

  const stop = (reason = "stopped") => {
    for (const job of pending.values()) job.reject(new Error(reason));
    pending.clear();
    worker?.terminate();
    worker = null;
  };

  const open = () => {
    if (worker) return worker;
    const w = new Worker(new URL("./faces.worker.ts", import.meta.url), { type: "module", name });
    w.addEventListener("message", (event: MessageEvent<FacesResponse>) => {
      const job = pending.get(event.data.id);
      if (!job) return;
      pending.delete(event.data.id);
      if (event.data.type === "result") job.resolve(event.data.faces);
      else job.reject(new Error(event.data.message));
    });
    w.addEventListener("error", () => stop("worker-failed"));
    worker = w;
    return w;
  };

  return {
    get usedAt() {
      return usedAt;
    },
    stop,
    find(image, options) {
      const w = open();
      usedAt = Date.now();
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => stop("timeout"), LIMIT_MS);
        pending.set(id, {
          resolve: (faces) => {
            clearTimeout(timer);
            resolve(faces);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        });
        w.postMessage({ id, type: "faces", image, far: options?.far === true } satisfies FacesRequest);
      });
    },
  };
}
