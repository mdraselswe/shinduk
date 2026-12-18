import { toBase64Url } from "@/lib/crypto";

/**
 * Duplicate detection (ADR 0008). The quick fingerprint reads at most 128 KiB,
 * so a full folder scan stays fast; only candidates get a full SHA-256.
 */

const EDGE = 64 * 1024;
const SLICE = 8 * 1024 * 1024;

/**
 * One read of a file gets this long. On iPhone a file copy kept in browser
 * storage can stop answering: the read is tried once more another way, then
 * the file counts as unreadable instead of holding its upload forever.
 */
export const READ_LIMIT_MS = 20_000;

function within<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(TIMED_OUT), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
const TIMED_OUT = Symbol("timed-out");

function readWithReader(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      reader.result instanceof ArrayBuffer ? resolve(reader.result) : reject(new Error("unreadable"));
    reader.onerror = () => reject(new Error("unreadable"));
    reader.readAsArrayBuffer(blob);
  });
}

/** Bytes [start, end) of a file; throws "unreadable" when the file stops answering. */
export async function readBytes(file: Blob, start: number, end?: number): Promise<Uint8Array> {
  const part = file.slice(start, end);
  const first = await within(part.arrayBuffer(), READ_LIMIT_MS);
  if (first !== TIMED_OUT) return new Uint8Array(first);
  if (typeof FileReader === "undefined") throw new Error("unreadable");
  const second = await within(readWithReader(part), READ_LIMIT_MS);
  if (second === TIMED_OUT) throw new Error("unreadable");
  return new Uint8Array(second);
}

const digest = async (data: BufferSource) =>
  toBase64Url(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", data)));

/** size + SHA-256(first 64 KiB ‖ last 64 KiB). */
export async function quickFingerprint(file: Blob): Promise<string> {
  const head = await readBytes(file, 0, EDGE);
  const tail = file.size > EDGE ? await readBytes(file, Math.max(EDGE, file.size - EDGE)) : new Uint8Array(0);
  const joined = new Uint8Array(head.byteLength + tail.byteLength + 8);
  new DataView(joined.buffer).setFloat64(0, file.size);
  joined.set(head, 8);
  joined.set(tail, 8 + head.byteLength);
  return `${String(file.size)}:${await digest(joined)}`;
}

/** Full SHA-256 of a file of any size, read in slices so memory stays flat. */
export async function fullHash(
  file: Blob,
  options: { onProgress?: (done: number) => void; signal?: AbortSignal } = {},
): Promise<string> {
  const { createSHA256 } = await import("hash-wasm");
  const hasher = await createSHA256();
  hasher.init();
  for (let offset = 0; offset < file.size; offset += SLICE) {
    options.signal?.throwIfAborted();
    hasher.update(await readBytes(file, offset, offset + SLICE));
    options.onProgress?.(Math.min(file.size, offset + SLICE));
  }
  return toBase64Url(hasher.digest("binary"));
}
