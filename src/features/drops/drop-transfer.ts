import {
  decryptBytes,
  decryptStream,
  encryptBlob,
  encryptBytes,
  encryptedSize,
  toBase64Url,
  fromBase64Url,
} from "@/lib/crypto";
import { DropError, type DropApi, type RemoteFile, type RemotePiece } from "./drop-api";
import { DROP_PIECE, newId, sealMeta } from "./drop-link";

/**
 * Sending files into a shared folder and getting them back (docs/adr/0014).
 * Telegram lets a bot post about 20 messages a minute in a group, so small
 * files travel together: each is encrypted on its own and several go in one
 * piece, each at its own place in it. Big files are split into pieces.
 */

/** Files up to this size (encrypted) are packed with others. */
export const PACK_UNDER = 8 * 1024 * 1024;
const THUMB_EDGE = 320;
const TRIES = 5;

export interface Outgoing {
  file: File;
  /** Folder inside the shared folder, "" at the top. */
  folder: string;
}

export interface SendProgress {
  done: number;
  total: number;
  files: number;
  sent: number;
}

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError"));
    });
  });

/** Sends one piece, waiting when Telegram asks to slow down and trying again after a lost connection. */
async function sendPiece(api: DropApi, blob: Blob, signal?: AbortSignal): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    signal?.throwIfAborted();
    try {
      return (await api.putPiece(blob, signal)).piece;
    } catch (error) {
      if (error instanceof DropError && error.status === 429) {
        await wait(((error.retry ?? 5) + 1) * 1000, signal);
        continue;
      }
      const lost = !(error instanceof DropError) || error.status >= 500;
      if (!lost || attempt >= TRIES || signal?.aborted) throw error;
      await wait(2 ** attempt * 1000, signal);
    }
  }
}

/** A small picture of a photo, encrypted, for the grid. Null for other files. */
export async function sealedThumb(file: File, key: CryptoKey): Promise<string | undefined> {
  if (!file.type.startsWith("image/") || typeof createImageBitmap === "undefined") return undefined;
  try {
    const probe = await createImageBitmap(file);
    const scale = Math.min(1, THUMB_EDGE / Math.max(probe.width, probe.height));
    const width = Math.max(1, Math.round(probe.width * scale));
    const height = Math.max(1, Math.round(probe.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d")?.drawImage(probe, 0, 0, width, height);
    probe.close();
    const jpeg = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.72 });
    const sealed = await encryptBytes(new Uint8Array(await jpeg.arrayBuffer()), key);
    const text = toBase64Url(sealed);
    return text.length < 96 * 1024 ? text : undefined;
  } catch {
    return undefined;
  }
}

/** Reads an encrypted stream into blobs of `size` bytes (the last shorter). */
async function* cut(stream: ReadableStream<Uint8Array>, size: number): AsyncGenerator<Blob> {
  const reader = stream.getReader();
  let buffer: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (value) {
      let chunk = value;
      while (length + chunk.byteLength >= size) {
        const take = size - length;
        buffer.push(chunk.slice(0, take));
        yield new Blob(buffer as BlobPart[]);
        buffer = [];
        length = 0;
        chunk = chunk.slice(take);
      }
      if (chunk.byteLength) {
        buffer.push(chunk);
        length += chunk.byteLength;
      }
    }
    if (done) break;
  }
  if (length) yield new Blob(buffer as BlobPart[]);
}

/** Sends files into the folder. Returns how many arrived. */
export async function sendFiles(
  api: DropApi,
  key: CryptoKey,
  outgoing: readonly Outgoing[],
  onProgress: (progress: SendProgress) => void,
  signal?: AbortSignal,
): Promise<number> {
  const total = outgoing.reduce((n, o) => n + encryptedSize(o.file.size), 0);
  const progress: SendProgress = { done: 0, total, files: outgoing.length, sent: 0 };
  onProgress({ ...progress });

  const register = async (o: Outgoing, pieces: RemotePiece[], size: number, thumb?: string) => {
    const meta = await sealMeta(
      {
        n: o.file.name,
        p: o.folder,
        t: o.file.type || "application/octet-stream",
        s: o.file.size,
        m: o.file.lastModified,
      },
      key,
    );
    await api.addFile({ id: newId(), meta, size, pieces, ...(thumb ? { thumb } : {}) });
    progress.sent += 1;
  };

  // Small files wait here until the pack is full.
  let pack: { o: Outgoing; bytes: Uint8Array; thumb?: string | undefined }[] = [];
  let packSize = 0;
  const flush = async () => {
    if (!pack.length) return;
    const blob = new Blob(pack.map((p) => p.bytes as BlobPart));
    const piece = await sendPiece(api, blob, signal);
    let offset = 0;
    for (const p of pack) {
      await register(p.o, [{ piece, offset, length: p.bytes.byteLength }], p.bytes.byteLength, p.thumb);
      offset += p.bytes.byteLength;
    }
    progress.done += blob.size;
    onProgress({ ...progress });
    pack = [];
    packSize = 0;
  };

  for (const o of outgoing) {
    signal?.throwIfAborted();
    const size = encryptedSize(o.file.size);
    const thumb = await sealedThumb(o.file, key);
    if (size < PACK_UNDER) {
      if (packSize + size > DROP_PIECE) await flush();
      const bytes = new Uint8Array(await new Response(encryptBlob(o.file, key)).arrayBuffer());
      pack.push({ o, bytes, thumb });
      packSize += bytes.byteLength;
      continue;
    }
    await flush();
    const pieces: RemotePiece[] = [];
    for await (const blob of cut(encryptBlob(o.file, key), DROP_PIECE)) {
      const piece = await sendPiece(api, blob, signal);
      pieces.push({ piece, offset: 0, length: blob.size });
      progress.done += blob.size;
      onProgress({ ...progress });
    }
    await register(o, pieces, size, thumb);
    onProgress({ ...progress });
  }
  await flush();
  return progress.sent;
}

/** A file from the folder, decrypted. */
export async function fetchFile(
  api: DropApi,
  file: Pick<RemoteFile, "pieces">,
  key: CryptoKey,
  type: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const parts: Uint8Array[] = [];
  for (const p of file.pieces)
    parts.push(await api.piece(p.piece, { offset: p.offset, length: p.length }, signal));
  const stream = new Blob(parts as BlobPart[]).stream().pipeThrough(decryptStream(key));
  return new Blob([await new Response(stream).arrayBuffer()], { type });
}

/** The grid picture of a file, decrypted; null when it has none. */
export async function fetchThumb(api: DropApi, fileId: string, key: CryptoKey): Promise<Blob | null> {
  const text = await api.thumb(fileId).catch(() => null);
  if (!text) return null;
  try {
    return new Blob([await decryptBytes(fromBase64Url(text), key)], { type: "image/jpeg" });
  } catch {
    return null;
  }
}
