/**
 * Files picked on a phone (gallery, share, drag and drop). A small pick is
 * copied into IndexedDB so it survives a reload; a big one stays in memory
 * only, so backing up a whole gallery never fills the phone's storage twice.
 * If the app closes first, picking the same files again picks up where it
 * left off: the uploaded ones are skipped by fingerprint.
 */

import { dropInbox, inboxOf } from "@/infrastructure/native";

/** Picks up to this size are kept in browser storage until uploaded. */
export const KEEP_COPY_LIMIT = 300 * 1024 * 1024;

const held = new Map<string, File>();

export function holdFile(id: string, file: File): void {
  held.set(id, file);
}

export function heldFile(id: string): File | undefined {
  return held.get(id);
}

/** Nobody needs the file any more. The Android app's own copy of a shared or scanned one goes too. */
export function releaseFile(id: string): void {
  const file = held.get(id);
  const kept = file && inboxOf(file);
  if (kept) void dropInbox([kept.doc]).catch(() => undefined);
  held.delete(id);
}

/** "photo.jpg" → "photo (2).jpg", for a different file that arrives under a name already used. */
export function numberedPath(path: string, n: number): string {
  const slash = path.lastIndexOf("/");
  const dir = slash >= 0 ? path.slice(0, slash + 1) : "";
  const name = path.slice(slash + 1);
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  return `${dir}${base} (${String(n)})${ext}`;
}
