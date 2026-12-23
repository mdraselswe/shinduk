import { toBase64Url } from "@/lib/crypto";
import { readBytes } from "./hashing";
import { imageInfo } from "./image-thumb";

/**
 * The media worker: full-file SHA-256 and photo thumbnails, off the page's
 * main thread, so scrolling and taps stay smooth while a big backup runs.
 */

export type MediaRequest =
  | { id: number; type: "hash"; file: Blob }
  | { id: number; type: "thumb"; file: Blob; heic: boolean; light: number }
  | { id: number; type: "abort" };

export type MediaResponse =
  | { id: number; type: "progress"; done: number }
  | { id: number; type: "result"; value: unknown }
  | { id: number; type: "error"; message: string };

const SLICE = 8 * 1024 * 1024;
const aborted = new Set<number>();
const scope = self as unknown as {
  postMessage: (message: MediaResponse) => void;
  addEventListener: (type: "message", listener: (event: MessageEvent<MediaRequest>) => void) => void;
};

async function hash(id: number, file: Blob): Promise<string> {
  const { createSHA256 } = await import("hash-wasm");
  const hasher = await createSHA256();
  hasher.init();
  for (let offset = 0; offset < file.size; offset += SLICE) {
    if (aborted.has(id)) throw new Error("aborted");
    hasher.update(await readBytes(file, offset, offset + SLICE));
    scope.postMessage({ id, type: "progress", done: Math.min(file.size, offset + SLICE) });
  }
  return toBase64Url(hasher.digest("binary"));
}

scope.addEventListener("message", (event) => {
  const request = event.data;
  if (request.type === "abort") {
    aborted.add(request.id);
    return;
  }
  const work =
    request.type === "hash"
      ? hash(request.id, request.file)
      : imageInfo(request.file, request.heic, request.light);
  work
    .then(
      (value) => scope.postMessage({ id: request.id, type: "result", value }),
      (error: unknown) =>
        scope.postMessage({
          id: request.id,
          type: "error",
          message: error instanceof Error ? error.message : String(error),
        }),
    )
    .finally(() => aborted.delete(request.id));
});
