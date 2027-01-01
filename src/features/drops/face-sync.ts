"use client";

import { buildIndex, decodeIndex, encodeIndex, type BuildProgress } from "@/features/face-search";
import { mimeOf, type DropEntry, type DropViewEntry } from "@/features/library";
import { decryptBytes, encryptBytes } from "@/lib/crypto";
import { faceFinder } from "@/lib/faces/client";
import { dropKey } from "./drop-link";
import { fetchFile } from "./drop-transfer";
import { ownerApi, type DropItem } from "./drops-owner";

/**
 * The owner's device reads the faces of a public link's photos, so its guests
 * can find their own with a selfie (docs/adr/0017). What was read before is
 * kept on the relay, encrypted, and only new photos are looked at.
 */

/** Photos sent from this device since the page opened: read from here, not downloaded again. */
export const originals = new Map<string, File>();

const isHeic = (type: string) => type === "image/heic" || type === "image/heif";

async function photoBlob(drop: DropEntry, item: DropItem, type: string, signal: AbortSignal) {
  const blob: Blob =
    originals.get(item.remote.id) ?? (await fetchFile(ownerApi(drop), item.remote, item.key, type, signal));
  if (!isHeic(type)) return blob;
  const { heicTo } = await import("heic-to");
  return heicTo({ blob, type: "image/jpeg", quality: 0.9 }).catch(() => blob);
}

export async function syncFaces(
  drop: DropEntry,
  view: DropViewEntry,
  items: readonly DropItem[],
  { onProgress, signal }: { onProgress: (progress: BuildProgress) => void; signal: AbortSignal },
) {
  const api = ownerApi(drop);
  const key = await dropKey(view.key);
  const { files } = await api.viewFiles(view.id);
  const chosen = files ? new Set(files) : null;
  const sealed = await api.faces(view.id);
  const have = sealed ? decodeIndex(await decryptBytes(sealed, key)) : null;
  const finder = faceFinder("shinduk-link-faces");
  const stop = () => finder.stop();
  signal.addEventListener("abort", stop);
  try {
    return await buildIndex({
      photos: items.flatMap((item) => {
        const type = mimeOf(item.meta.n, item.meta.t);
        if (item.remote.trashedAt || !type.startsWith("image/") || type === "image/svg+xml") return [];
        if (chosen && !chosen.has(item.remote.id)) return [];
        return [{ id: item.remote.id, load: (s: AbortSignal) => photoBlob(drop, item, type, s) }];
      }),
      have,
      find: async (photo) => (await finder.find(photo, { far: true })).map((f) => f.embedding),
      save: async (index) => {
        await api.putFaces(view.id, await encryptBytes(encodeIndex(index), key));
      },
      onProgress,
      signal,
    });
  } finally {
    signal.removeEventListener("abort", stop);
    finder.stop("done");
  }
}
