import {
  decryptBytes,
  decryptStream,
  encryptBlob,
  encryptBytes,
  encryptedSize,
  toBase64Url,
  fromBase64Url,
} from "@/lib/crypto";
import { randomBytes } from "@/lib/crypto";
import { waitToRetry } from "@/lib/retry";
import { DropError, type DropApi, type RemoteFile, type RemotePiece } from "./drop-api";
import { cleanPath, DROP_PIECE, newId, sealMeta } from "./drop-link";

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

/** What an upload that stopped has done already, so the next try carries on from there. Lives in the page. */
export interface SendMemory {
  done: Set<File>;
  /** Big files half sent: the same nonce makes the same encrypted pieces again. */
  parts: Map<File, { nonce: Uint8Array<ArrayBuffer>; pieces: RemotePiece[] }>;
  /** Told of each file that arrived, with its id there. */
  sent?: (id: string, file: File) => void;
}
export const newMemory = (): SendMemory => ({ done: new Set(), parts: new Map() });

/** Gives back the space of pieces no file took. */
export async function forgetUpload(api: DropApi, memory: SendMemory): Promise<void> {
  const pieces = [...memory.parts.values()].flatMap((p) => p.pieces);
  memory.parts.clear();
  for (const p of pieces) await api.dropPiece(p.piece).catch(() => undefined);
}

/** Leaves out files that are already there: same name, folder, size and date. */
export function withoutThere(
  outgoing: readonly Outgoing[],
  there: readonly { name: string; folder: string; size: number; modified: number }[],
): Outgoing[] {
  const key = (folder: string, name: string, size: number, modified: number) =>
    JSON.stringify([cleanPath(folder), name, size, modified]);
  const known = new Set(there.map((f) => key(f.folder, f.name, f.size, f.modified)));
  return outgoing.filter((o) => !known.has(key(o.folder, o.file.name, o.file.size, o.file.lastModified)));
}

/** Runs a call to the relay, waiting when Telegram asks to slow down and trying again after a lost connection. */
async function keepTrying<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 1; ;) {
    signal?.throwIfAborted();
    try {
      return await work();
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error instanceof DropError && error.status === 429) {
        await waitToRetry(attempt, signal, error.retry ?? 5);
        continue;
      }
      const lost = !(error instanceof DropError) || error.status >= 500;
      if (!lost || attempt >= TRIES) throw error;
      await waitToRetry(attempt + 1, signal);
      attempt += 1;
    }
  }
}
const sendPiece = async (api: DropApi, blob: Blob, signal?: AbortSignal) =>
  (await keepTrying(() => api.putPiece(blob, signal), signal)).piece;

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

/**
 * Sends files into the folder. Returns how many arrived. When it stops half-way
 * `memory` knows what is there: with it, the next call sends only the rest.
 */
export async function sendFiles(
  api: DropApi,
  key: CryptoKey,
  outgoing: readonly Outgoing[],
  onProgress: (progress: SendProgress) => void,
  signal?: AbortSignal,
  memory: SendMemory = newMemory(),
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
    const id = newId();
    await keepTrying(
      () =>
        api.addFile({ id, meta, size, pieces, ...(thumb ? { thumb } : {}) }).catch((error: unknown) => {
          // The answer to the last try was lost: it is there.
          if (error instanceof DropError && error.code === "exists") return;
          throw error;
        }),
      signal,
    );
    memory.done.add(o.file);
    memory.sent?.(id, o.file);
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
    const part = memory.parts.get(o.file) ?? { nonce: randomBytes(8), pieces: [] };
    memory.parts.set(o.file, part);
    let n = 0;
    for await (const blob of cut(encryptBlob(o.file, key, undefined, part.nonce), DROP_PIECE)) {
      // Sent by the try before this one.
      if (n >= part.pieces.length)
        part.pieces.push({ piece: await sendPiece(api, blob, signal), offset: 0, length: blob.size });
      n += 1;
      progress.done += blob.size;
      onProgress({ ...progress });
    }
    await register(o, part.pieces, size, thumb).catch((error: unknown) => {
      // The relay dropped pieces that waited over a day: the next try sends them again.
      if (error instanceof DropError && error.code === "bad_piece") memory.parts.delete(o.file);
      throw error;
    });
    memory.parts.delete(o.file);
    onProgress({ ...progress });
  }
  await flush();
  return progress.sent;
}

/** A file from the folder, decrypted, as a stream: no more than a piece of it is in memory. */
export function openFile(
  api: DropApi,
  file: Pick<RemoteFile, "pieces">,
  key: CryptoKey,
  signal?: AbortSignal,
): ReadableStream<Uint8Array> {
  let n = 0;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const p = file.pieces[n];
        if (!p) return controller.close();
        controller.enqueue(
          await keepTrying(() => api.piece(p.piece, { offset: p.offset, length: p.length }, signal), signal),
        );
        n += 1;
      },
    },
    { highWaterMark: 0 },
  ).pipeThrough(decryptStream(key));
}

/** The whole file at once, for a preview or a small download. */
export async function fetchFile(
  api: DropApi,
  file: Pick<RemoteFile, "pieces">,
  key: CryptoKey,
  type: string,
  signal?: AbortSignal,
): Promise<Blob> {
  // A Response keeps a big blob on the disk where the browser can.
  const blob = await new Response(openFile(api, file, key, signal)).blob();
  return new Blob([blob], { type });
}

/** The grid picture of a file, decrypted; null when it has none. */
export async function fetchThumb(
  api: DropApi,
  fileId: string,
  key: CryptoKey,
  ahead?: readonly string[],
): Promise<Blob | null> {
  const text = await api.thumb(fileId, ahead).catch(() => null);
  if (!text) return null;
  try {
    return new Blob([await decryptBytes(fromBase64Url(text), key)], { type: "image/jpeg" });
  } catch {
    return null;
  }
}
