"use client";

import { features } from "@/config";
import { libraryDb, type FileEntry, type RemotePart } from "@/features/library";
import { telegram } from "@/infrastructure/telegram";
import { decryptStream } from "@/lib/crypto";
import { vaultKey } from "@/features/vault";
import { uniqueNames, zipSize, zipStream, type ZipItem } from "@/lib/zip-write";

/**
 * Reading files back out of Telegram: whole-file streams (parts joined,
 * vault files decrypted), aligned byte ranges for video seeking, thumbnails
 * and saving to disk.
 */

const BLOCK = 1024 * 1024;

/** The file's bytes, in order, across all its parts (vault files decrypted, part by part). */
export function fileStream(
  entry: FileEntry,
  options: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {},
): ReadableStream<Uint8Array> {
  let key: CryptoKey | null = null;
  if (entry.vault) {
    key = vaultKey();
    if (!key) throw new Error("vault-locked");
  }
  const total = entry.parts.reduce((n, p) => n + p.size, 0);
  let index = 0;
  let before = 0;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        if (!reader) {
          const part = entry.parts[index];
          if (!part) {
            controller.close();
            return;
          }
          const base = before;
          const body = telegram().download({
            chatId: part.chatId,
            messageId: part.messageId,
            ...(options.signal ? { signal: options.signal } : {}),
            onProgress: (done) => options.onProgress?.(base + done, total),
          });
          // Each vault part is its own SHK1 stream.
          reader = (key ? body.pipeThrough(decryptStream(key)) : body).getReader();
        }
        const { done, value } = await reader.read();
        if (!done) {
          controller.enqueue(value);
          return;
        }
        before += entry.parts[index]?.size ?? 0;
        index += 1;
        reader = null;
      }
    },
    async cancel(reason) {
      await reader?.cancel(reason);
    },
  });
}

export async function fileBlob(
  entry: FileEntry,
  options: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<Blob> {
  const blob = await new Response(fileStream(entry, options)).blob();
  return new Blob([blob], { type: entry.mime });
}

export async function fileAsFile(entry: FileEntry, displayName: string, signal?: AbortSignal): Promise<File> {
  const blob = await fileBlob(entry, signal ? { signal } : {});
  return new File([blob], displayName, { type: entry.mime, lastModified: entry.modifiedAt });
}

// ── ranges (video streaming through the service worker) ─────────────────────

const blockCache = new Map<string, Promise<Uint8Array>>();
/** Pieces nobody asks for any more leave the memory (up to 24 MB) after this. */
const BLOCKS_IDLE_MS = 2 * 60_000;
let blocksTimer: ReturnType<typeof setTimeout> | undefined;
/** A video that plays on has this many blocks ready or on their way: a few seconds, also of a 4K one. */
const MAX_AHEAD = 6;
let lastBlock = "";
let inARow = 0;

/**
 * How many blocks to fetch ahead: one after opening or a jump, more with each
 * block played in a row, so looking around in a video costs little data.
 */
function blocksAhead(file: string, offset: number): number {
  const key = `${file}:${String(offset)}`;
  // The player asks twice for a block now and then.
  if (key !== lastBlock) inARow = lastBlock === `${file}:${String(offset - BLOCK)}` ? inARow + 1 : 0;
  lastBlock = key;
  return Math.min(MAX_AHEAD, 1 + inARow * 2);
}

/** The viewer closed: the pieces of its video leave the memory. */
export function forgetBlocks(): void {
  clearTimeout(blocksTimer);
  blockCache.clear();
  lastBlock = "";
}

function block(chatId: number, messageId: number, offset: number): Promise<Uint8Array> {
  clearTimeout(blocksTimer);
  blocksTimer = setTimeout(forgetBlocks, BLOCKS_IDLE_MS);
  const key = `${String(chatId)}:${String(messageId)}:${String(offset)}`;
  let hit = blockCache.get(key);
  if (!hit) {
    hit = telegram().downloadChunk({ chatId, messageId, offset, limit: BLOCK });
    hit.catch(() => blockCache.delete(key));
    blockCache.set(key, hit);
    if (blockCache.size > 24) {
      const oldest = blockCache.keys().next().value;
      if (oldest !== undefined) blockCache.delete(oldest);
    }
  }
  return hit;
}

/** Bytes [start, end) of a (non-vault) file, possibly fewer if the range crosses a part. */
export async function readRange(entry: FileEntry, start: number, end: number): Promise<Uint8Array> {
  let partStart = 0;
  for (const part of entry.parts) {
    const partEnd = partStart + part.size;
    if (start < partEnd) {
      const local = start - partStart;
      const aligned = Math.floor(local / BLOCK) * BLOCK;
      const now = block(part.chatId, part.messageId, aligned);
      // The player asks for the next piece only when this one ends: have it ready by then.
      if (features.media.videoAhead) {
        const ahead = blocksAhead(`${String(part.chatId)}:${String(part.messageId)}`, aligned);
        for (let next = aligned + BLOCK; next <= aligned + ahead * BLOCK && next < part.size; next += BLOCK)
          void block(part.chatId, part.messageId, next).catch(() => undefined);
      }
      const data = await now;
      const from = local - aligned;
      const to = Math.min(data.byteLength, from + (Math.min(end, partEnd) - start));
      return data.slice(from, to);
    }
    partStart = partEnd;
  }
  return new Uint8Array(0);
}

/** Answers the service worker's range requests (scripts/sw.template.js → askPage). */
export function listenForRangeRequests(): () => void {
  if (!("serviceWorker" in navigator)) return () => undefined;
  const onMessage = (event: MessageEvent) => {
    const data = event.data as { type?: string; fileId?: string; start?: number; end?: number } | null;
    const port = event.ports[0];
    if (data?.type !== "shk-range" || !port || !data.fileId) return;
    // Tells the service worker this tab is awake, so it doesn't ask another one too.
    port.postMessage({ working: true });
    void (async () => {
      try {
        const entry = await libraryDb().files.get(data.fileId ?? "");
        if (!entry || entry.vault) throw new Error("not-found");
        const bytes = await readRange(entry, data.start ?? 0, data.end ?? 0);
        port.postMessage({ ok: true, bytes }, [bytes.buffer]);
      } catch (error) {
        port.postMessage({ ok: false, error: error instanceof Error ? error.message : "failed" });
      }
    })();
  };
  navigator.serviceWorker.addEventListener("message", onMessage);
  return () => navigator.serviceWorker.removeEventListener("message", onMessage);
}

/** A URL the <video> element can seek in, when the service worker is running. */
export function streamUrl(entry: FileEntry): string | null {
  if (entry.vault || !navigator.serviceWorker?.controller) return null;
  const params = new URLSearchParams({ size: String(entry.size), type: entry.mime });
  return `/__stream/${encodeURIComponent(entry.id)}?${params.toString()}`;
}

// ── thumbnails ───────────────────────────────────────────────────────────────

const thumbUrls = new Map<string, Promise<string | null>>();
const readyUrls = new Map<string, string>();
let thumbQueue: Promise<unknown> = Promise.resolve();
let inFlight = 0;

/** The thumbnail if it was already loaded: lets a tile that scrolls back in show at once. */
export const loadedThumbnail = (fileId: string): string | null => readyUrls.get(fileId) ?? null;

let wanted = new Map<string, ((blob: Blob | null) => void)[]>();

/** Thumbnails asked for together are read together: one look in the database and one paint for a row of tiles. */
function storedThumbnail(fileId: string): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (wanted.size === 0) {
      setTimeout(() => {
        const batch = wanted;
        wanted = new Map();
        const ids = [...batch.keys()];
        void libraryDb()
          .thumbs.bulkGet(ids)
          .catch(() => [])
          .then((rows) =>
            ids.forEach((id, i) => batch.get(id)?.forEach((done) => done(rows[i]?.blob ?? null))),
          );
      }, 16);
    }
    wanted.set(fileId, [...(wanted.get(fileId) ?? []), resolve]);
  });
}

let toFind = new Map<string, RemotePart>();
let finding: Promise<void> | null = null;

/**
 * Asks Telegram about the messages of a screenful of tiles in one go (a new
 * device has no thumbnails yet); each thumbnail then finds its message at hand.
 */
function findTogether(part: RemotePart): Promise<void> {
  toFind.set(`${String(part.chatId)}:${String(part.messageId)}`, part);
  finding ??= new Promise((resolve) => setTimeout(resolve, 16)).then(async () => {
    const parts = [...toFind.values()];
    toFind = new Map();
    finding = null;
    const byChat = Map.groupBy(parts, (p) => p.chatId);
    for (const [chatId, list] of byChat) {
      // Not reached: the thumbnail itself asks again, and says so.
      await telegram()
        .getDocuments(
          chatId,
          list.map((p) => p.messageId),
        )
        .catch(() => undefined);
    }
  });
  return finding;
}

/**
 * The file's thumbnail picture (cached in IndexedDB, else fetched from Telegram), or null when it has none.
 * Throws when Telegram can't be reached: ask again later.
 */
export async function thumbnailBlob(entry: FileEntry): Promise<Blob | null> {
  const db = libraryDb();
  const stored = await storedThumbnail(entry.id);
  if (stored) return stored;
  if (entry.vault) return null;
  const first = entry.parts[0];
  if (!first) return null;
  if (features.media.thumbBatches) await findTogether(first);
  // At most 4 thumbnail downloads at a time, so a big grid doesn't flood Telegram.
  while (inFlight >= 4) await thumbQueue;
  inFlight += 1;
  const job = telegram()
    .thumbnail(first.chatId, first.messageId)
    .finally(() => {
      inFlight -= 1;
    });
  thumbQueue = job.catch(() => null);
  const blob = await job;
  if (!blob) return null;
  await db.thumbs.put({ fileId: entry.id, blob, at: Date.now() });
  // The stored copy is read from the disk when needed; the fetched one would stay in memory for as long as its URL.
  return (await db.thumbs.get(entry.id).catch(() => undefined))?.blob ?? blob;
}

/** A blob: URL of the file's thumbnail (cached in IndexedDB), or null when it has none. */
export function thumbnailUrl(entry: FileEntry): Promise<string | null> {
  const cached = thumbUrls.get(entry.id);
  if (cached) return cached;
  const promise = (async () => {
    const blob = await thumbnailBlob(entry);
    return blob ? URL.createObjectURL(blob) : null;
  })();
  promise.then(
    (url) => url && readyUrls.set(entry.id, url),
    () => thumbUrls.delete(entry.id),
  );
  thumbUrls.set(entry.id, promise);
  return promise;
}

export function forgetThumbnails(): void {
  for (const p of thumbUrls.values()) void p.then((url) => url && URL.revokeObjectURL(url));
  thumbUrls.clear();
  readyUrls.clear();
}

/** Settings → "Clear thumbnails": they come back from Telegram when needed. */
export async function clearThumbnailCache(): Promise<void> {
  forgetThumbnails();
  await libraryDb().thumbs.clear();
}

// ── saving ───────────────────────────────────────────────────────────────────

type SavePicker = (options: { suggestedName?: string }) => Promise<FileSystemFileHandle>;

/** Saves a file: streamed straight to disk where the browser allows it, else through a download. */
export async function saveFile(
  entry: FileEntry,
  displayName: string,
  options: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<boolean> {
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (picker) {
    let handle: FileSystemFileHandle;
    try {
      handle = await picker({ suggestedName: displayName });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return false;
      throw error;
    }
    const writable = await handle.createWritable();
    await fileStream(entry, options).pipeTo(writable);
    return true;
  }
  const blob = await fileBlob(entry, options);
  downloadBlob(blob, displayName);
  return true;
}

/** Without a save picker (iPhone, Firefox) a ZIP is built in memory first: keep it to this. */
export const ZIP_MEMORY_LIMIT = 1.5 * 1024 ** 3;

/** ZIP entries for files: `paths` are the names inside the archive (folders allowed). */
export function zipItems(
  entries: readonly FileEntry[],
  paths: readonly string[],
  signal?: AbortSignal,
): ZipItem[] {
  const names = uniqueNames(paths);
  return entries.map((entry, i) => ({
    name: names[i] ?? entry.name,
    size: entry.size,
    modifiedAt: entry.modifiedAt,
    open: () => fileStream(entry, signal ? { signal } : {}),
  }));
}

/**
 * Saves many files as one ZIP: streamed straight to disk where the browser
 * allows it (Chrome, Edge), else built in memory up to ZIP_MEMORY_LIMIT.
 * False when the user cancelled the save dialog.
 */
export async function saveZip(
  items: readonly ZipItem[],
  zipName: string,
  options: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<boolean> {
  const total = items.reduce((n, i) => n + i.size, 0);
  const stream = () =>
    zipStream(items, {
      onProgress: (done) => options.onProgress?.(done, total),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (picker) {
    let handle: FileSystemFileHandle;
    try {
      handle = await picker({ suggestedName: zipName });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return false;
      throw error;
    }
    const writable = await handle.createWritable();
    await stream().pipeTo(writable);
    return true;
  }
  if (zipSize(items) > ZIP_MEMORY_LIMIT) throw new Error("zip-too-big");
  const blob = await new Response(stream()).blob();
  downloadBlob(new Blob([blob], { type: "application/zip" }), zipName);
  return true;
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Native share sheet with the files themselves (WhatsApp, Messenger, email…). */
export const SHARE_FILES_LIMIT = 200 * 1024 * 1024;

export function canShareFiles(): boolean {
  if (typeof navigator === "undefined" || !navigator.canShare) return false;
  try {
    return navigator.canShare({ files: [new File([""], "x.txt", { type: "text/plain" })] });
  } catch {
    return false;
  }
}

export async function shareFiles(files: File[]): Promise<"shared" | "cancelled"> {
  try {
    await navigator.share({ files });
    return "shared";
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
    throw error;
  }
}

/**
 * True when none of the file's Telegram messages exist any more: it was
 * deleted for good (on this device or another one) and only the list here
 * still has it. False when any part is there or Telegram can't be asked now.
 */
export async function missingOnTelegram(entry: Pick<FileEntry, "parts">): Promise<boolean> {
  if (!entry.parts.length || (typeof navigator !== "undefined" && navigator.onLine === false)) return false;
  try {
    const byChat = new Map<number, number[]>();
    for (const p of entry.parts) byChat.set(p.chatId, [...(byChat.get(p.chatId) ?? []), p.messageId]);
    for (const [chatId, ids] of byChat) {
      const found = await telegram().getDocuments(chatId, ids);
      if (found.some((d) => d !== null)) return false;
    }
    return true;
  } catch {
    return false;
  }
}
