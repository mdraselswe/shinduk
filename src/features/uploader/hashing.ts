import { toBase64Url } from "@/lib/crypto";

/**
 * Duplicate detection (ADR 0008). The quick fingerprint reads at most 128 KiB,
 * so a full folder scan stays fast; only candidates get a full SHA-256.
 */

const EDGE = 64 * 1024;
const SLICE = 8 * 1024 * 1024;

const digest = async (data: BufferSource) =>
  toBase64Url(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", data)));

/** size + SHA-256(first 64 KiB ‖ last 64 KiB). */
export async function quickFingerprint(file: Blob): Promise<string> {
  const head = new Uint8Array(await file.slice(0, EDGE).arrayBuffer());
  const tail =
    file.size > EDGE
      ? new Uint8Array(await file.slice(Math.max(EDGE, file.size - EDGE)).arrayBuffer())
      : new Uint8Array(0);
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
    hasher.update(new Uint8Array(await file.slice(offset, offset + SLICE).arrayBuffer()));
    options.onProgress?.(Math.min(file.size, offset + SLICE));
  }
  return toBase64Url(hasher.digest("binary"));
}
