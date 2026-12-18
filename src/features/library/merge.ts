import type { AlbumEntry, AlbumItem, AlbumsSnapshot, AlbumTombstone, FileEntry } from "./types";

/**
 * Merging another device's index backup (ADR 0010). Pure, for tests; applied
 * by mergeSnapshot. A file is never added twice or dropped here: only where
 * it shows (folder, name, trash, favourite) can change, the newer side winning.
 */

/** What of a file to take from another device's copy: its newer folder, name, trash and favourite. */
export function newerFileChanges(
  local: FileEntry,
  remote: FileEntry,
): Pick<FileEntry, "path" | "name" | "originPath" | "trashedAt" | "favorite" | "changedAt"> | null {
  const theirs = remote.changedAt ?? 0;
  if (theirs <= (local.changedAt ?? 0)) return null;
  // The vault's paths are encrypted with its key: both copies share it, but a vault file never moves.
  if (local.vault !== remote.vault || local.sourceId !== remote.sourceId) return null;
  return {
    path: remote.path,
    name: remote.name,
    originPath: remote.originPath,
    trashedAt: remote.trashedAt,
    favorite: remote.favorite,
    changedAt: theirs,
  };
}

export const MAX_ALBUM_TOMBSTONES = 2000;

/** Both lists of deleted albums, the later time kept for each. */
export function mergeTombstones(
  a: readonly AlbumTombstone[],
  b: readonly AlbumTombstone[],
): AlbumTombstone[] {
  const byId = new Map<string, number>();
  for (const t of [...a, ...b]) byId.set(t.id, Math.max(byId.get(t.id) ?? 0, t.at));
  return [...byId]
    .map(([id, at]) => ({ id, at }))
    .sort((x, y) => x.at - y.at)
    .slice(-MAX_ALBUM_TOMBSTONES);
}

export interface AlbumMergePlan {
  /** Albums to write, each with its whole list of items (it replaces the one here). */
  put: { album: AlbumEntry; items: AlbumItem[] }[];
  /** Albums to delete here (another device deleted them after their last change here). */
  drop: string[];
  tombstones: AlbumTombstone[];
}

/** Albums by id: the newer `updatedAt` wins, with its items; a deletion wins over older changes. */
export function planAlbumMerge(
  local: { albums: readonly AlbumEntry[]; tombstones: readonly AlbumTombstone[] },
  remote: AlbumsSnapshot | undefined,
): AlbumMergePlan {
  const tombstones = mergeTombstones(local.tombstones, remote?.deleted ?? []);
  const deletedAt = new Map(tombstones.map((t) => [t.id, t.at]));
  const mine = new Map(local.albums.map((a) => [a.id, a]));
  const put: AlbumMergePlan["put"] = [];
  for (const album of remote?.albums ?? []) {
    const gone = deletedAt.get(album.id);
    if (gone !== undefined && gone >= album.updatedAt) continue;
    const here = mine.get(album.id);
    if (here && here.updatedAt >= album.updatedAt) continue;
    put.push({ album, items: (remote?.items ?? []).filter((i) => i.albumId === album.id) });
  }
  const drop = local.albums
    .filter((a) => {
      const gone = deletedAt.get(a.id);
      return gone !== undefined && gone >= a.updatedAt;
    })
    .map((a) => a.id);
  return { put, drop, tombstones };
}
