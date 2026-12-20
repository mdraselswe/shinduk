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

/** SHA-256 of bytes already in memory; the same text as fullHash gives. */
export const bytesHash = digest;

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

/** A hash that isn't finished: how far it got, and hash-wasm's own state there. */
export interface HashState {
  at: number;
  state: Uint8Array;
}

/**
 * SHA-256 of a big file from the very bytes that are sent, so it is read once
 * (ADR 0008). Bytes come in order; those already counted (an upload that
 * carries on) are skipped.
 */
export interface RunningHash {
  add(start: number, bytes: Uint8Array): void;
  state(): HashState;
  /** The hash, once all `size` bytes went through. */
  end(size: number): string;
}

/** Starts a running hash, or carries one on; null when the kept state no longer fits (a new version of hash-wasm). */
export async function runningHash(from?: HashState): Promise<RunningHash | null> {
  const { createSHA256 } = await import("hash-wasm");
  const hasher = await createSHA256();
  hasher.init();
  let at = 0;
  if (from) {
    try {
      hasher.load(from.state);
      at = from.at;
    } catch {
      return null;
    }
  }
  let done: string | undefined;
  return {
    add(start, bytes) {
      if (start > at) throw new Error("hash-gap");
      const end = start + bytes.byteLength;
      if (end <= at) return;
      hasher.update(start === at ? bytes : bytes.subarray(at - start));
      at = end;
    },
    state: () => ({ at, state: hasher.save() }),
    end(size) {
      if (at !== size) throw new Error("hash-gap");
      done ??= toBase64Url(hasher.digest("binary"));
      return done;
    },
  };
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
