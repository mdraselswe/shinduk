"use client";

import { publicEnv } from "@/config/env";
import { fileStream, zipItems, zipSize, zipStream } from "@/features/files";
import {
  getMeta,
  libraryDb,
  logActivity,
  markDirty,
  META,
  type FileEntry,
  type ShareEntry,
} from "@/features/library";
import { telegram } from "@/infrastructure/telegram";
import { encryptBlob, encryptedSize, encryptJson, randomBytes, toBase64Url } from "@/lib/crypto";
import {
  newShareSecret,
  pieceCount,
  SHARE_PIECE_SIZE,
  shareContentKey,
  shareUrl,
  type ExpiryDays,
  type ShareManifest,
} from "./link";

/**
 * Makes an encrypted share link (ADR 0008): encrypt in the browser, send the
 * ciphertext in ≤ 19 MB pieces to the share bot, register the share with the
 * relay, wait until the relay has seen every piece.
 */

export const relayUrl = () => publicEnv.NEXT_PUBLIC_RELAY_URL?.replace(/\/$/, "") ?? null;
export const shareBot = () => publicEnv.NEXT_PUBLIC_SHARE_BOT;

export interface ShareOptions {
  expiresInDays: ExpiryDays;
  maxDownloads: number | null;
  password: string;
}

export type ShareProgress =
  | { phase: "encrypting"; done: number; total: number }
  | { phase: "confirming"; received: number; total: number };

const BOT_STARTED = "shareBotStarted";

async function relay<T>(path: string, init: RequestInit = {}): Promise<T> {
  const base = relayUrl();
  if (!base) throw new Error("no-relay");
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init.headers },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `relay-${String(res.status)}`);
  return body;
}

/** Reads a stream into pieces of exactly `size` bytes (the last one shorter). */
async function* pieces(stream: ReadableStream<Uint8Array>, size: number): AsyncGenerator<Blob> {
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
 * What a link carries: one file as it is, or several (a folder, an album) as
 * one ZIP whose exact size is known before it is written.
 */
function shareContent(
  entries: readonly FileEntry[],
  names: readonly string[],
  zipName: string,
  signal?: AbortSignal,
) {
  const [first] = entries;
  if (!first) throw new Error("nothing-to-share");
  if (entries.length === 1)
    return {
      name: names[0] ?? first.name,
      size: first.size,
      mime: first.mime,
      stream: () => fileStream(first, signal ? { signal } : {}),
    };
  const items = zipItems(entries, names, signal);
  return {
    name: zipName,
    size: zipSize(items),
    mime: "application/zip",
    stream: () => zipStream(items, signal ? { signal } : {}),
  };
}

export async function createShare(
  entries: readonly FileEntry[],
  names: readonly string[],
  zipName: string,
  options: ShareOptions,
  onProgress: (p: ShareProgress) => void,
  signal?: AbortSignal,
): Promise<ShareEntry> {
  const content = shareContent(entries, names, zipName, signal);
  const displayName = content.name;
  const userId = (await telegram().currentUser())?.id;
  if (!userId) throw new Error("signed-out");
  const invite = (await getMeta<string>(META.inviteCode)) ?? "";
  const secret = newShareSecret();
  const key = await shareContentKey(secret, options.password || undefined);
  const cipherSize = encryptedSize(content.size);
  const count = pieceCount(cipherSize);
  const manifest: ShareManifest = {
    name: displayName,
    size: content.size,
    mime: content.mime,
    pieces: count,
    chunkSize: SHARE_PIECE_SIZE,
    createdAt: Date.now(),
  };
  const ownerSecret = toBase64Url(randomBytes(24));
  const created = await relay<{ expiresAt: number }>("/api/shares", {
    method: "POST",
    headers: { "X-Invite": invite },
    body: JSON.stringify({
      id: secret.id,
      ownerTgId: userId,
      ownerSecret,
      manifest: await encryptJson(manifest, key),
      pieces: count,
      expiresInDays: options.expiresInDays,
      maxDownloads: options.maxDownloads,
      hasPassword: Boolean(options.password),
    }),
  });

  // A user's first message to a bot must open the chat.
  const bot = shareBot();
  if (!(await getMeta<boolean>(BOT_STARTED))) {
    await telegram().sendText(bot, "/start");
    await libraryDb().meta.put({ key: BOT_STARTED, value: true });
  }

  // Plain bytes → SHK1 ciphertext → 19 MB pieces → the bot.
  const plain = await new Response(content.stream()).blob();
  const cipher = encryptBlob(plain, key);
  let sent = 0;
  let n = 0;
  for await (const piece of pieces(cipher, SHARE_PIECE_SIZE)) {
    signal?.throwIfAborted();
    const base = sent;
    await telegram().sendDocumentTo(bot, {
      file: piece,
      fileName: `${secret.id}.${String(n)}.shk`,
      fileSize: piece.size,
      mime: "application/octet-stream",
      caption: `shk-share:${secret.id}:${String(n)}`,
      onProgress: (done) => onProgress({ phase: "encrypting", done: base + done, total: cipherSize }),
      ...(signal ? { signal } : {}),
    });
    sent += piece.size;
    n += 1;
  }

  // The relay learns each piece from the bot's webhook; wait until it has them all.
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const info = await relay<{ received: number; ready: boolean }>(`/api/shares/${secret.id}`);
    onProgress({ phase: "confirming", received: info.received, total: count });
    if (info.ready) break;
    await new Promise((r) => setTimeout(r, 1500));
  }

  const share: ShareEntry = {
    id: secret.id,
    fileIds: entries.map((e) => e.id),
    name: displayName,
    size: content.size,
    url: shareUrl(window.location.origin, secret),
    ownerSecret,
    createdAt: Date.now(),
    expiresAt: created.expiresAt,
    maxDownloads: options.maxDownloads,
    hasPassword: Boolean(options.password),
    vault: entries.some((e) => e.vault),
  };
  await libraryDb().shares.put(share);
  await markDirty();
  await logActivity({ kind: "share", text: `share:${displayName}` });
  return share;
}

export async function revokeShare(share: ShareEntry): Promise<void> {
  await relay(`/api/shares/${share.id}`, {
    method: "DELETE",
    headers: { "X-Owner-Secret": share.ownerSecret },
  }).catch((error: unknown) => {
    if (!(error instanceof Error && error.message === "not_found")) throw error;
  });
  await libraryDb().shares.update(share.id, { expiresAt: Math.min(share.expiresAt, Date.now()) });
  await markDirty();
}

// ── receiving (the public /s/ page) ──────────────────────────────────────────

export interface PublicShare {
  id: string;
  manifest: string;
  pieces: number;
  ready: boolean;
  received: number;
  expiresAt: number;
  hasPassword: boolean;
  downloadsLeft: number | null;
}

export const fetchShare = (id: string) => relay<PublicShare>(`/api/shares/${id}`);

export async function startDownload(id: string): Promise<{ ticket: string; pieces: number }> {
  return relay(`/api/shares/${id}/start`, { method: "POST", body: "{}" });
}

/** The whole ciphertext, piece by piece, as one stream. */
export function downloadPieces(
  id: string,
  ticket: string,
  count: number,
  onBytes: (n: number) => void,
): ReadableStream<Uint8Array> {
  const base = relayUrl() ?? "";
  let n = 0;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        if (!reader) {
          if (n >= count) {
            controller.close();
            return;
          }
          const res = await fetch(`${base}/api/shares/${id}/piece/${String(n)}`, {
            headers: { "X-Ticket": ticket },
          });
          if (!res.ok || !res.body) throw new Error(`piece-${String(n)}`);
          reader = res.body.getReader();
        }
        const { done, value } = await reader.read();
        if (!done) {
          onBytes(value.byteLength);
          controller.enqueue(value);
          return;
        }
        reader = null;
        n += 1;
      }
    },
  });
}
