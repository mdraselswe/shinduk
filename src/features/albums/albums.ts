"use client";

import {
  getMeta,
  libraryDb,
  markDirty,
  mergeTombstones,
  META,
  setMeta,
  withRemovals,
  type AlbumEntry,
  type AlbumItem,
  type AlbumTombstone,
  type FileEntry,
} from "@/features/library";

/**
 * Custom albums (ADR 0010). An album is a list of file ids in the local
 * index, backed up with it. Nothing here touches Telegram: creating,
 * emptying or deleting an album never moves or removes a file.
 *
 * Vault files are never added: an album is shown without the vault being
 * unlocked, so it would show what the vault hides. Files in the trash are
 * hidden from albums and come back when restored.
 */

export const ALBUM_NAME_MAX = 80;

export interface AlbumSummary {
  album: AlbumEntry;
  count: number;
  cover: FileEntry | null;
}

/** Why an album name can't be used, or null. Pure, for tests. */
export function albumNameProblem(name: string): "empty" | "long" | null {
  const clean = name.trim();
  if (!clean) return "empty";
  if (clean.length > ALBUM_NAME_MAX) return "long";
  return null;
}

function cleanName(name: string): string {
  const clean = name.trim().replace(/\s+/g, " ");
  const problem = albumNameProblem(clean);
  if (problem) throw new Error(problem);
  return clean;
}

/** A file an album shows: still in the index, not in the trash, not in the vault. */
export function visibleInAlbum(file: FileEntry | undefined): file is FileEntry {
  return !!file && !file.trashedAt && !file.vault;
}

/** Newest first, like the photo timeline. */
const byDateDesc = (a: FileEntry, b: FileEntry) => b.date - a.date || b.uploadedAt - a.uploadedAt;

/** The album's cover: the chosen photo while it is visible, else its newest photo or video, else its newest file. */
export function pickCover(
  album: Pick<AlbumEntry, "coverFileId">,
  files: readonly FileEntry[],
): FileEntry | null {
  const chosen = album.coverFileId ? files.find((f) => f.id === album.coverFileId) : undefined;
  if (chosen) return chosen;
  const sorted = [...files].sort(byDateDesc);
  return sorted.find((f) => f.kind === "photo" || f.kind === "video") ?? sorted[0] ?? null;
}

export async function createAlbum(name: string, fileIds: readonly string[] = []): Promise<string> {
  const db = libraryDb();
  const now = Date.now();
  const id = crypto.randomUUID();
  await db.transaction("rw", [db.albums, db.albumItems, db.files], async () => {
    await db.albums.add({ id, name: cleanName(name), createdAt: now, updatedAt: now, namedAt: now });
    await putItems(id, fileIds, now);
  });
  await markDirty();
  return id;
}

export async function renameAlbum(id: string, name: string): Promise<void> {
  const clean = cleanName(name);
  const db = libraryDb();
  const album = await db.albums.get(id);
  if (!album) throw new Error("missing");
  if (album.name === clean) return;
  const now = Date.now();
  await db.albums.update(id, { name: clean, updatedAt: now, namedAt: now });
  await markDirty();
}

/** Deletes the album only; its files stay where they are. Other devices delete it too. */
export async function deleteAlbum(id: string): Promise<void> {
  const db = libraryDb();
  await db.transaction("rw", [db.albums, db.albumItems, db.meta], async () => {
    await db.albums.delete(id);
    await db.albumItems.where("albumId").equals(id).delete();
    const known = (await getMeta<AlbumTombstone[]>(META.deletedAlbums)) ?? [];
    await setMeta(META.deletedAlbums, mergeTombstones(known, [{ id, at: Date.now() }]));
  });
  await markDirty();
}

/** Adds files that exist and aren't in the vault; returns how many were new to the album. */
async function putItems(albumId: string, fileIds: readonly string[], now: number): Promise<number> {
  const db = libraryDb();
  const unique = [...new Set(fileIds)];
  if (!unique.length) return 0;
  const files = await db.files.bulkGet(unique);
  const allowed = files.filter((f): f is FileEntry => !!f && !f.vault).map((f) => f.id);
  const present = await db.albumItems.bulkGet(allowed.map((fileId): [string, string] => [albumId, fileId]));
  const fresh = allowed.filter((_, i) => !present[i]);
  await db.albumItems.bulkPut(fresh.map((fileId) => ({ albumId, fileId, addedAt: now })));
  return fresh.length;
}

export async function addToAlbum(albumId: string, fileIds: readonly string[]): Promise<number> {
  const db = libraryDb();
  const now = Date.now();
  const added = await db.transaction("rw", [db.albums, db.albumItems, db.files], async () => {
    const album = await db.albums.get(albumId);
    if (!album) throw new Error("missing");
    const n = await putItems(albumId, fileIds, now);
    if (n) await db.albums.update(albumId, { updatedAt: now, ...joinable(album) });
    return n;
  });
  if (added) await markDirty();
  return added;
}

/** Takes files out of the album (not out of the library). Returns what was removed, for Undo. */
export async function removeFromAlbum(albumId: string, fileIds: readonly string[]): Promise<AlbumItem[]> {
  const db = libraryDb();
  const removed = await db.transaction("rw", [db.albums, db.albumItems], async () => {
    const keys = [...new Set(fileIds)].map((fileId): [string, string] => [albumId, fileId]);
    const items = (await db.albumItems.bulkGet(keys)).filter((i): i is AlbumItem => !!i);
    if (!items.length) return items;
    await db.albumItems.bulkDelete(items.map((i): [string, string] => [i.albumId, i.fileId]));
    const album = await db.albums.get(albumId);
    const now = Date.now();
    if (album)
      await db.albums.update(albumId, {
        updatedAt: now,
        ...joinable(album),
        removed: withRemovals(
          album.removed,
          // Never before it was put in, even when this device's clock is behind.
          items.map((i) => ({ fileId: i.fileId, at: Math.max(now, i.addedAt) })),
        ),
        ...(album.coverFileId && items.some((i) => i.fileId === album.coverFileId)
          ? { coverFileId: undefined, coverAt: now }
          : {}),
      });
    return items;
  });
  if (removed.length) await markDirty();
  return removed;
}

/** From its first change here, an album from an older version of the app is joined like a new one. */
const joinable = (album: AlbumEntry) => ({ namedAt: album.namedAt ?? album.createdAt });

/** Undo for removeFromAlbum: puts the same files back, later than their removal. */
export async function restoreAlbumItems(items: readonly AlbumItem[]): Promise<void> {
  if (!items.length) return;
  const db = libraryDb();
  await db.transaction("rw", [db.albums, db.albumItems], async () => {
    const albums = new Set(items.map((i) => i.albumId));
    const live = (await db.albums.bulkGet([...albums])).filter((a): a is AlbumEntry => !!a);
    const liveIds = new Set(live.map((a) => a.id));
    const back = items.filter((i) => liveIds.has(i.albumId));
    const now = Date.now();
    await db.albumItems.bulkPut(back.map((i) => ({ ...i, addedAt: Math.max(now, i.addedAt) })));
    for (const a of live) {
      const here = new Set(back.filter((i) => i.albumId === a.id).map((i) => i.fileId));
      await db.albums.update(a.id, {
        updatedAt: now,
        ...joinable(a),
        removed: a.removed?.filter((r) => !here.has(r.fileId)),
      });
    }
  });
  await markDirty();
}

export async function setAlbumCover(albumId: string, fileId: string): Promise<void> {
  const db = libraryDb();
  const album = await db.albums.get(albumId);
  if (!album || !(await db.albumItems.get([albumId, fileId]))) throw new Error("missing");
  const now = Date.now();
  await db.albums.update(albumId, {
    coverFileId: fileId,
    updatedAt: now,
    coverAt: now,
    ...joinable(album),
  });
  await markDirty();
}

/** Every album with how many files it shows and its cover, newest changed first. */
export async function listAlbums(): Promise<AlbumSummary[]> {
  const db = libraryDb();
  const [albums, items] = await Promise.all([db.albums.toArray(), db.albumItems.toArray()]);
  const files = await db.files.bulkGet([...new Set(items.map((i) => i.fileId))]);
  const byId = new Map(files.filter(visibleInAlbum).map((f) => [f.id, f]));
  const perAlbum = new Map<string, FileEntry[]>();
  for (const item of items) {
    const file = byId.get(item.fileId);
    if (!file) continue;
    const list = perAlbum.get(item.albumId) ?? [];
    list.push(file);
    perAlbum.set(item.albumId, list);
  }
  return albums
    .map((album) => {
      const list = perAlbum.get(album.id) ?? [];
      return { album, count: list.length, cover: pickCover(album, list) };
    })
    .sort((a, b) => b.album.updatedAt - a.album.updatedAt);
}

/** The files an album shows, newest first. */
export async function albumFiles(albumId: string): Promise<FileEntry[]> {
  const db = libraryDb();
  const items = await db.albumItems.where("albumId").equals(albumId).toArray();
  const files = await db.files.bulkGet(items.map((i) => i.fileId));
  return files.filter(visibleInAlbum).sort(byDateDesc);
}

export async function getAlbum(albumId: string): Promise<AlbumEntry | undefined> {
  return libraryDb().albums.get(albumId);
}
